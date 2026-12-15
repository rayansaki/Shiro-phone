// App icons: original drawings in the style of phone app icons (not copies of any real app's logo).
import { esc } from './window.js';

let n = 0;
const uid = (name) => `sphi-${name}-${++n}`;
const svg = (size, body) => `<svg class="sph-appicon" width="${size}" height="${size}" viewBox="0 0 60 60" aria-hidden="true">${body}</svg>`;
const grad = (id, a, b, dir = 'v') => `<defs><linearGradient id="${id}" x1="0" y1="0" x2="${dir === 'd' ? 1 : 0}" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>`;

const BUBBLE = 'M30 15c-10.5 0-19 6.6-19 14.8 0 4.6 2.7 8.7 7 11.4-.4 2.6-1.7 5-3.6 6.8 3.8-.2 7.2-1.6 9.8-3.9 1.8.4 3.8.6 5.8.6 10.5 0 19-6.6 19-14.9S40.5 15 30 15z';

export const ICONS = {
    messages: (s) => { const g = uid('ms'); return svg(s, `${grad(g, '#5BE27A', '#22B24C')}<rect width="60" height="60" rx="14" fill="url(#${g})"/><path d="${BUBBLE}" fill="#fff"/>`); },
    gallery: (s) => { const g = uid('gl'); return svg(s, `${grad(g, '#FFB86B', '#F2557A', 'd')}<rect width="60" height="60" rx="14" fill="url(#${g})"/><rect x="12" y="15" width="36" height="30" rx="5" fill="#fff" fill-opacity=".95"/><circle cx="22" cy="24" r="3.5" fill="#F7A440"/><path d="M15 42l10-11 7 7 4-4 9 8z" fill="#F2557A"/>`); },
    map: (s) => svg(s, '<rect width="60" height="60" rx="14" fill="#EAF2E3"/><path d="M0 40L60 22v10L0 50z" fill="#fff"/><path d="M18 0h9L40 60h-9z" fill="#fff"/><path d="M0 14h20V0H0z" fill="#B9DFA6"/><path d="M44 60V44h16v16z" fill="#9CC9EA"/><path d="M38 12c-5.5 0-10 4.3-10 9.7 0 6.8 10 16.3 10 16.3s10-9.5 10-16.3c0-5.4-4.5-9.7-10-9.7z" fill="#F04A4A"/><circle cx="38" cy="21.5" r="3.6" fill="#fff"/>'),
    calendar: (s, { weekday = '', day = '' } = {}) => svg(s, `<rect width="60" height="60" rx="14" fill="#fff"/><text x="30" y="20" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="700" fill="#F0453A">${esc(weekday.slice(0, 3).toUpperCase() || 'CAL')}</text><text x="30" y="47" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="27" font-weight="400" fill="#16181D">${esc(day || '·')}</text>`),
    timeline: (s) => { const g = uid('tl'); return svg(s, `${grad(g, '#3B3F58', '#1E2133')}<rect width="60" height="60" rx="14" fill="url(#${g})"/><circle cx="30" cy="31" r="15" fill="none" stroke="#C9A7F5" stroke-width="3"/><path d="M30 22v9l6 4" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/><path d="M15 17l-2 7 7-1" fill="none" stroke="#C9A7F5" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`); },
    notes: (s) => svg(s, '<rect width="60" height="60" rx="14" fill="#FFFDF5"/><rect width="60" height="17" rx="14" fill="#F7C948"/><rect y="9" width="60" height="8" fill="#F7C948"/><path d="M12 28h36M12 36h36M12 44h24" stroke="#D9D4C3" stroke-width="2.5" stroke-linecap="round"/>'),
    shots: (s) => { const g = uid('sc'); return svg(s, `${grad(g, '#7B6CF6', '#3E8EF7', 'd')}<rect width="60" height="60" rx="14" fill="url(#${g})"/><rect x="21" y="13" width="18" height="34" rx="4" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M12 20v-6h6M48 20v-6h-6M12 40v6h6M48 40v6h-6" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>`); },
    settings: (s) => { const g = uid('st'); return svg(s, `${grad(g, '#A9AFBC', '#6E7584')}<rect width="60" height="60" rx="14" fill="url(#${g})"/><circle cx="30" cy="30" r="13" fill="none" stroke="#F4F5F7" stroke-width="5" stroke-dasharray="5 3.2"/><circle cx="30" cy="30" r="8" fill="none" stroke="#F4F5F7" stroke-width="3"/>`); },
};

export const BATTERY = '<svg width="27" height="13" viewBox="0 0 27 13" aria-hidden="true"><rect x="0.5" y="0.5" width="23" height="12" rx="3.5" fill="none" stroke="currentColor" stroke-opacity=".5"/><rect x="2.5" y="2.5" width="15.2" height="8" rx="2" fill="currentColor"/><rect x="24.5" y="4" width="2" height="5" rx="1" fill="currentColor" fill-opacity=".5"/></svg>';
