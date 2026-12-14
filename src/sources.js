// The free apps' sources: Memory Books summaries, the character's picture folder, and HTML blocks in replies.
import { isStoryMessage, isPendingSwipe, mediaKind, chatMediaIndex, htmlFences, textForShots, isShotTag, parseScene } from './logic.js';
import { ctx, currentCharacter } from './state.js';

// ---------- Notes: Memory Books summaries ----------

const QUICK_MEMORY_HEADER = 'Standing facts (still true now';

async function loadBook(name) {
    const c = ctx();
    if (typeof c.loadWorldInfo === 'function') return c.loadWorldInfo(name);
    const wi = await import('../../../../world-info.js');
    return wi.loadWorldInfo(name);
}

/** The lorebook Memory Books writes to: the chat's own, else the character's main one. */
export function memoryBookName() {
    const c = ctx();
    const chatBook = c.chatMetadata?.world_info;
    if (chatBook) return chatBook;
    const ch = currentCharacter();
    return ch?.data?.extensions?.world || '';
}

/** Summaries, newest first: [{ title, content }]. Quick Memory's "Standing facts" entries are left out. */
export async function loadNotes() {
    const name = memoryBookName();
    if (!name) return { book: '', notes: [] };
    const data = await loadBook(name);
    const entries = Object.values(data?.entries || {}).filter(e => e && !e.disable && String(e.content || '').trim());
    const tagged = entries.filter(e => e.stmemorybooks);
    const list = (tagged.length ? tagged : entries).filter(e => !String(e.content).includes(QUICK_MEMORY_HEADER));
    // Memory Books marks its entries and records the messages each covers (STMB_start, STMB_end).
    const rank = (e) => Number(e.STMB_end ?? e.displayIndex ?? e.order ?? 0) || 0;
    list.sort((a, b) => rank(b) - rank(a) || (Number(b.uid) || 0) - (Number(a.uid) || 0));
    return {
        book: name,
        notes: list.map(e => ({
            title: String(e.comment || '').trim(),
            content: String(e.content).trim(),
            start: Number.isFinite(Number(e.STMB_start)) ? Number(e.STMB_start) : null,
            end: Number.isFinite(Number(e.STMB_end)) ? Number(e.STMB_end) : null,
        })),
    };
}

// ---------- Gallery: SillyTavern's own picture folder for the character ----------

/** The folder SillyTavern's Gallery uses: a custom one set in the Gallery, else the character's name. */
export function galleryFolder() {
    const ch = currentCharacter();
    if (!ch) return '';
    const custom = ctx().extensionSettings?.gallery?.folders?.[ch.avatar];
    return custom || ch.name;
}

export const fileUrl = (folder, file) => `user/images/${encodeURIComponent(folder)}/${encodeURIComponent(file)}`;

/** Files in the folder, newest first, each with its message and prompt when it appears in this chat. */
export async function loadGallery() {
    const folder = galleryFolder();
    if (!folder) return { folder: '', items: [] };
    const c = ctx();
    const res = await fetch('/api/images/list', {
        method: 'POST',
        headers: c.getRequestHeaders(),
        body: JSON.stringify({ folder, sortField: 'date', sortOrder: 'desc', type: 3 }),
    });
    if (!res.ok) throw new Error(`SillyTavern couldn't list the pictures (HTTP ${res.status}).`);
    const files = (await res.json()).map(f => (typeof f === 'string' ? f : f?.name || f?.file)).filter(Boolean);
    const inChat = chatMediaIndex(c.chat);
    const items = files.filter(mediaKind).map(file => ({ file, kind: mediaKind(file), url: fileUrl(folder, file), ...(inChat.get(file) || {}) }));
    return { folder, items };
}

// ---------- Screenshots: HTML the model wrote inside replies ----------

/** Top-level HTML blocks in a message (not Stitch's markup), as HTML strings. */
export function htmlBlocks(mes) {
    const out = [...htmlFences(mes)];
    const t = document.createElement('template');
    t.innerHTML = textForShots(mes);
    for (const el of t.content.children) {
        if (isShotTag(el.tagName) && el.textContent.trim()) out.push(el.outerHTML);
    }
    return out;
}

/** Every block in the chat, newest first: [{ index, html, date, time }]. */
export function collectShots(chat = ctx().chat) {
    const out = [];
    let scene = null;
    chat.forEach((m, i) => {
        if (!isStoryMessage(m) || m.is_user || isPendingSwipe(m)) return;
        scene = parseScene(m.mes) || scene;
        for (const html of htmlBlocks(m.mes)) out.push({ index: i, html, date: scene?.date || '', time: scene?.time || '' });
    });
    return out.reverse();
}
