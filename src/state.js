// Settings, the current chat, and where the phone keeps its data.
import { EXTRA } from './logic.js';

export const KEY = 'shiro_phone';  // extension settings
export const META = 'shiro_phone'; // chat metadata: map spots, calendar, last sync
export { EXTRA };                  // message extra: what the phone read from that message

export const ctx = () => SillyTavern.getContext();

const DEFAULTS = {
    profileId: '',
    reasoning: 'minimal',
    maxTokens: 6000,
    batchSize: 30,
    syncOnOpen: true,
    confirmOver: 60, // ask before reading more than this many messages at once
};

export function settings() {
    const es = ctx().extensionSettings;
    if (!es[KEY] || typeof es[KEY] !== 'object') es[KEY] = {};
    for (const [k, v] of Object.entries(DEFAULTS)) if (es[KEY][k] === undefined) es[KEY][k] = structuredClone(v);
    return es[KEY];
}

export const saveSettings = () => ctx().saveSettingsDebounced();

export function isSoloChat() {
    const c = ctx();
    return !c.groupId && c.characterId !== undefined && c.characterId !== null && !!c.characters?.[c.characterId] && !!c.getCurrentChatId?.();
}

export function currentCharacter() {
    const c = ctx();
    return isSoloChat() ? c.characters[c.characterId] : null;
}

export const names = () => ({ char: ctx().name2 || 'the character', user: ctx().name1 || 'the user' });

export function chatMeta() {
    const c = ctx();
    const m = c.chatMetadata?.[META];
    return m && typeof m === 'object' ? m : {};
}

export function setChatMeta(patch) {
    const c = ctx();
    if (!c.chatMetadata) return;
    c.chatMetadata[META] = { ...chatMeta(), ...patch };
    c.saveMetadataDebounced?.();
}

/** Saves what the phone read on a message, on the message and on its current swipe (so swiping back brings it back). */
export function writeRead(msg, data) {
    msg.extra = msg.extra && typeof msg.extra === 'object' ? msg.extra : {};
    msg.extra[EXTRA] = data;
    const info = Array.isArray(msg.swipe_info) ? msg.swipe_info[msg.swipe_id ?? 0] : null;
    if (info && typeof info === 'object') {
        info.extra = info.extra && typeof info.extra === 'object' ? info.extra : {};
        info.extra[EXTRA] = structuredClone(data);
    }
}

/** Changes the hand-made parts (hidden and added texts) of a message's record. */
export function patchRead(msg, patch) {
    const prev = msg.extra?.[EXTRA] || { fp: '', texts: [], places: [], hidden: [], added: [] };
    writeRead(msg, { ...prev, ...patch });
}
