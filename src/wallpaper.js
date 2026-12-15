// Wallpaper: a picture from the Gallery or the computer, shrunk to phone size in the browser and saved
// in SillyTavern's images under "Shiro Phone" (not in the chat file, not in the character's gallery).
import { ctx, chatMeta, setChatMeta } from './state.js';

export const FOLDER = 'Shiro Phone';
const MAX_SIDE = 1280;
const QUALITY = 0.85;

export const wallpaper = () => {
    const w = chatMeta().wallpaper;
    return w && w.url ? { url: w.url, dim: Number.isFinite(Number(w.dim)) ? Number(w.dim) : 30 } : null;
};

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('That picture couldn\'t be opened.'));
        img.src = src;
    });
}

function readFile(file) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('That file couldn\'t be read.'));
        r.readAsDataURL(file);
    });
}

/** The picture as a JPEG (base64, no prefix), its longest side at most 1280 px. */
async function shrink(src) {
    const img = await loadImage(src);
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error('That picture has no size.');
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    const g = canvas.getContext('2d');
    if (!g) throw new Error('This browser can\'t resize pictures.');
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', QUALITY).split(',')[1];
}

async function upload(base64) {
    const c = ctx();
    const res = await fetch('/api/images/upload', {
        method: 'POST',
        headers: c.getRequestHeaders(),
        body: JSON.stringify({ image: base64, format: 'jpg', ch_name: FOLDER, filename: `wallpaper-${Date.now()}` }),
    });
    if (!res.ok) throw new Error(`SillyTavern couldn't save the picture (HTTP ${res.status}).`);
    const { path } = await res.json();
    if (!path) throw new Error('SillyTavern didn\'t say where it saved the picture.');
    return String(path).replace(/\\/g, '/');
}

/** Deletes an old wallpaper file, only if it's one of ours. */
async function removeFile(url) {
    if (!url || !decodeURIComponent(url).includes(`/images/${FOLDER}/`)) return;
    try {
        await fetch('/api/images/delete', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ path: decodeURIComponent(url) }) });
    } catch { /* a leftover file is harmless */ }
}

async function setFrom(src) {
    const path = await upload(await shrink(src));
    const old = wallpaper();
    setChatMeta({ wallpaper: { url: path, dim: old?.dim ?? 30 } });
    if (old?.url && old.url !== path) await removeFile(old.url);
}

export const setWallpaperFromUrl = (url) => setFrom(url);
export const setWallpaperFromFile = async (file) => {
    if (!file || !/^image\//.test(file.type)) throw new Error('Choose a picture file.');
    return setFrom(await readFile(file));
};

export async function removeWallpaper() {
    const old = wallpaper();
    setChatMeta({ wallpaper: null });
    if (old?.url) await removeFile(old.url);
}

export function setDim(dim) {
    const w = wallpaper();
    if (w) setChatMeta({ wallpaper: { ...w, dim: Math.max(0, Math.min(80, Math.round(Number(dim) || 0))) } });
}
