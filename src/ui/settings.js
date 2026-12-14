// The settings drawer in Extensions.
import { settings, saveSettings } from '../state.js';
import { profiles } from '../model.js';
import { esc } from './window.js';

const $id = (id) => document.getElementById(id);

const TEMPLATE = `
<div id="sph_settings" class="sph-settings">
    <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>Shiro Phone <span id="sph_version" class="sph-hint-inline"></span></b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
            <div class="sph-set-row"><button type="button" class="menu_button" id="sph_open">Open the phone</button></div>
            <div class="sph-set-hint">Also in the wand menu, or with <code>/phone</code>. Gallery, Timeline, Notes and Screenshots work without a model.</div>

            <h4>Model for texts, places and the calendar</h4>
            <label class="sph-set-field">Model
                <select id="sph_profile" class="text_pole"></select>
            </label>
            <div class="sph-set-hint">Taken from your connection profiles, but only the API, model and key. A cheap, fast model is enough. The phone never changes your main prompt.</div>
            <div class="sph-set-cols">
                <label class="sph-set-field">Reasoning
                    <select id="sph_reasoning" class="text_pole">
                        <option value="off">Off</option>
                        <option value="minimal">Minimal</option>
                        <option value="low">Low</option>
                        <option value="default">Model default</option>
                    </select>
                </label>
                <label class="sph-set-field">Max tokens
                    <input type="number" id="sph_max_tokens" class="text_pole" min="512" max="32000" step="256">
                </label>
            </div>
            <div class="sph-set-cols">
                <label class="sph-set-field">Messages per batch
                    <input type="number" id="sph_batch" class="text_pole" min="5" max="100" step="5">
                </label>
                <label class="sph-set-field">Ask before reading more than
                    <input type="number" id="sph_confirm" class="text_pole" min="0" max="5000" step="10">
                </label>
            </div>
            <label class="checkbox_label"><input type="checkbox" id="sph_sync_open"> <span>Read new messages when the phone opens</span></label>
            <div class="sph-set-hint">Otherwise only the Refresh button reads them. The phone never reads anything after a turn on its own.</div>
        </div>
    </div>
</div>`;

export async function createSettings({ open }) {
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return;
    const t = document.createElement('template');
    t.innerHTML = TEMPLATE.trim();
    host.appendChild(t.content.firstElementChild);
    const s = settings();

    const fillProfiles = () => {
        const sel = $id('sph_profile');
        const list = profiles();
        sel.innerHTML = `<option value="">— Choose a connection profile —</option>${list.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.model ? ` (${esc(p.model)})` : ''}</option>`).join('')}`;
        sel.value = list.some(p => p.id === s.profileId) ? s.profileId : '';
    };
    fillProfiles();
    $id('sph_profile').addEventListener('focus', fillProfiles);
    $id('sph_profile').addEventListener('change', (e) => { s.profileId = e.target.value; saveSettings(); });

    const bindNum = (id, key, min, max, def) => {
        const el = $id(id);
        el.value = s[key];
        el.addEventListener('change', () => {
            const v = Number(el.value);
            s[key] = Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def;
            el.value = s[key];
            saveSettings();
        });
    };
    bindNum('sph_max_tokens', 'maxTokens', 512, 32000, 6000);
    bindNum('sph_batch', 'batchSize', 5, 100, 30);
    bindNum('sph_confirm', 'confirmOver', 0, 5000, 60);

    const r = $id('sph_reasoning');
    r.value = s.reasoning;
    r.addEventListener('change', () => { s.reasoning = r.value; saveSettings(); });

    const so = $id('sph_sync_open');
    so.checked = !!s.syncOnOpen;
    so.addEventListener('change', () => { s.syncOnOpen = so.checked; saveSettings(); });

    $id('sph_open').addEventListener('click', open);

    try {
        const m = await (await fetch(new URL('../../manifest.json', import.meta.url))).json();
        $id('sph_version').textContent = `v${m.version}`;
    } catch { /* the version label is optional */ }
}
