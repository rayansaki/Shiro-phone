// Refresh: reads unread messages with the model (texts and places), then updates the calendar.
// Runs only when the phone opens or Refresh is pressed, never after a turn on its own.
import {
    unreadIndexes, isStoryMessage, isPendingSwipe, storyText, fingerprint, planBatches, buildSyncMessages,
    cleanSyncResult, makeRead, collectPlaces, parseScene, notebookPlans, importantStrings,
    buildCalendarMessages, cleanCalendar, calendarKey, buildPlacesMessages, cleanPlaces, buildingsFrom, placeKey,
} from './logic.js';
import { ctx, settings, names, isSoloChat, writeRead, chatMeta, setChatMeta } from './state.js';
import { callForJson, errText, profileLabel } from './model.js';

export const bus = new EventTarget();
const changed = () => bus.dispatchEvent(new Event('change'));

let running = null;
let status = { state: 'idle', done: 0, total: 0, error: '', note: '' };
export const getStatus = () => status;
export const isRunning = () => !!running;
function setStatus(patch) { status = { ...status, ...patch }; changed(); }

export function stopSync() { running?.controller.abort(); }

// While a reply is being written, its message is left for the next Refresh.
let generating = false;
export function setGenerating(v) { generating = !!v; }

/** Clears the last error or note, e.g. when another chat opens. */
export function resetStatus() { if (!running) status = { state: 'idle', done: 0, total: 0, error: '', note: '' }; }

const CONTEXT_COUNT = 3;
const CALENDAR_KEEP = 6; // recent calendar answers kept for swipes back and forth
const CONTEXT_CHARS = 1500;

function speaker(m) {
    const { char, user } = names();
    return m.is_user ? (m.name || user) : (m.name || char);
}

/** A few story messages before `index`, as background for the batch. */
function contextBefore(chat, index) {
    const out = [];
    for (let i = index - 1; i >= 0 && out.length < CONTEXT_COUNT; i--) {
        if (!isStoryMessage(chat[i])) continue;
        const text = storyText(chat[i].mes).slice(0, CONTEXT_CHARS);
        if (text) out.unshift({ n: i, name: speaker(chat[i]), text });
    }
    return out;
}

async function confirmBig(count) {
    const label = profileLabel(settings().profileId) || 'the chosen model';
    const text = `The phone will read ${count} messages with ${label} to find texts and places. Only new messages are read after this.`;
    try {
        const P = ctx().Popup;
        if (P?.show?.confirm) return !!(await P.show.confirm('Read this chat?', text));
    } catch { /* fall through */ }
    return window.confirm(text);
}

/** Reads what's unread. `ask`: confirm first when there are many messages. */
export async function sync({ ask = true } = {}) {
    if (running || !isSoloChat()) return;
    const s = settings();
    const chatId = ctx().getCurrentChatId();
    const controller = new AbortController();
    running = { controller, chatId };
    const sameChat = () => ctx().getCurrentChatId() === chatId;
    try {
        if (!s.profileId) { setStatus({ state: 'nomodel', error: '', note: '' }); return; }
        const chat = ctx().chat;
        let idx = unreadIndexes(chat);
        if (generating) idx = idx.filter(i => i !== chat.length - 1);
        if (idx.length > (Number(s.confirmOver) || 60) && ask) {
            setStatus({ state: 'asking', error: '', note: '' });
            if (!(await confirmBig(idx.length))) { setStatus({ state: 'idle', note: `${idx.length} messages not read yet.` }); return; }
        }
        const items = idx.map(i => ({ ref: chat[i], n: i, name: speaker(chat[i]), text: storyText(chat[i].mes), fp: fingerprint(chat[i].mes) }));
        // A message with nothing left once trackers are removed has nothing to report.
        let wrote = false;
        for (const it of items.filter(x => !x.text)) { writeRead(it.ref, makeRead(it.ref, null, it.fp)); wrote = true; }
        const toRead = items.filter(x => x.text);
        const batches = planBatches(toRead, Math.max(1, Number(s.batchSize) || 30));
        setStatus({ state: 'reading', done: 0, total: toRead.length, error: '', note: '' });
        const { char, user } = names();
        let done = 0;
        for (const batch of batches) {
            if (controller.signal.aborted || !sameChat()) break;
            const now = ctx().chat;
            const known = collectPlaces(now).known.slice(-40);
            const messages = buildSyncMessages({
                items: batch.map(b => ({ n: b.n, name: b.name, text: b.text })),
                context: contextBefore(now, now.indexOf(batch[0].ref) >= 0 ? now.indexOf(batch[0].ref) : batch[0].n),
                char, user, knownPlaces: known,
            });
            const json = await callForJson(messages, { signal: controller.signal });
            if (!sameChat()) break;
            const found = cleanSyncResult(json, batch.map(b => b.n));
            for (const b of batch) {
                if (!ctx().chat.includes(b.ref) || isPendingSwipe(b.ref)) continue;
                writeRead(b.ref, makeRead(b.ref, found.get(b.n), b.fp));
            }
            await ctx().saveChat();
            wrote = false;
            done += batch.length;
            setStatus({ done });
        }
        if (wrote && sameChat()) await ctx().saveChat();
        if (!controller.signal.aborted && sameChat()) await syncPlaces(controller.signal);
        if (!controller.signal.aborted && sameChat()) await syncCalendar(controller.signal);
        if (sameChat()) setChatMeta({ lastSync: Date.now() });
        setStatus({ state: 'idle', note: controller.signal.aborted ? 'Stopped. What was read so far is kept.' : '' });
    } catch (err) {
        if (controller.signal.aborted) setStatus({ state: 'idle', note: 'Stopped. What was read so far is kept.' });
        else setStatus({ state: 'error', error: errText(err) });
        console.warn('[Phone] Refresh failed', err);
    } finally {
        running = null;
        changed();
    }
}

/** Whether opening the phone has anything to do: unread messages, unsorted places or an out-of-date calendar. */
export function needsSync() {
    const chat = ctx().chat;
    if (unreadIndexes(chat).length) return true;
    const book = chatMeta().places || {};
    if (collectPlaces(chat).known.some(n => !book[placeKey(n)])) return true;
    const src = calendarSource(chat);
    return src.plans.length > 0 && chatMeta().calendar?.key !== calendarKey(src.plans, storyNow(chat)?.date);
}

// ---------- places: rooms grouped into buildings ----------

const PLACES_PER_CALL = 60;

/** Sends place names not seen before to the model once, to group rooms into buildings with an address. */
async function syncPlaces(signal) {
    const book = { ...(chatMeta().places || {}) };
    const fresh = collectPlaces(ctx().chat).known.filter(n => !book[placeKey(n)]);
    if (!fresh.length) return;
    setStatus({ state: 'places' });
    const { char, user } = names();
    for (let i = 0; i < fresh.length; i += PLACES_PER_CALL) {
        const chunk = fresh.slice(i, i + PLACES_PER_CALL);
        const buildings = buildingsFrom(Object.keys(book), book).slice(-60);
        const json = await callForJson(buildPlacesMessages({ names: chunk, buildings, char, user }), { signal });
        const found = cleanPlaces(json, chunk);
        // A name the model skipped is its own building, so it isn't asked about again.
        for (const n of chunk) book[placeKey(n)] = found.get(placeKey(n)) || { building: n.trim(), room: '', address: '', area: '' };
        setChatMeta({ places: book });
    }
}

// ---------- calendar ----------

/** The newest scene line: the story's "now". */
export function storyNow(chat = ctx().chat) {
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!isStoryMessage(chat[i]) || isPendingSwipe(chat[i])) continue;
        const s = parseScene(chat[i].mes);
        if (s) return s;
    }
    return null;
}

/** Plans for the calendar: the Shiro Notebook when it's on for this chat, otherwise the tracker's IMPORTANT STRINGS. */
export function calendarSource(chat = ctx().chat) {
    const nb = ctx().chatMetadata?.shiro_notebook;
    if (nb?.enabled && nb.seed) {
        let entries = nb.seed.notebook;
        for (let i = chat.length - 1; i >= 0; i--) {
            const snap = chat[i]?.extra?.shiro_notebook;
            if (!isPendingSwipe(chat[i]) && snap?.after && snap.epoch === nb.epoch) { entries = snap.after; break; }
        }
        return { kind: 'notebook', plans: notebookPlans(entries) };
    }
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!isStoryMessage(chat[i]) || isPendingSwipe(chat[i])) continue;
        const lines = importantStrings(chat[i].mes);
        if (lines.length) return { kind: 'tracker', plans: lines };
    }
    return { kind: 'none', plans: [] };
}

async function syncCalendar(signal) {
    const src = calendarSource();
    const now = storyNow();
    const today = now ? [now.date, now.time].filter(Boolean).join(', ') : '';
    if (!src.plans.length) { setChatMeta({ calendar: { key: '', events: [], undated: [], kind: src.kind, today } }); return; }
    const key = calendarKey(src.plans, now?.date);
    if (chatMeta().calendar?.key === key) return;
    // Swiping back to an earlier reply brings back its plans and date: reuse that answer.
    const recent = Array.isArray(chatMeta().calendarRecent) ? chatMeta().calendarRecent : [];
    const known = recent.find(c => c?.key === key);
    if (known) { setChatMeta({ calendar: known }); return; }
    setStatus({ state: 'calendar' });
    const { char, user } = names();
    const json = await callForJson(buildCalendarMessages({ today, plans: src.plans, char, user }), { signal });
    const calendar = { key, kind: src.kind, today, ...cleanCalendar(json) };
    setChatMeta({ calendar, calendarRecent: [calendar, ...recent.filter(c => c?.key !== key)].slice(0, CALENDAR_KEEP) });
}
