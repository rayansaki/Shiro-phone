// Shiro Phone: a phone for each chat, with texts, pictures, places, a timeline, a calendar, notes and screenshots.
import { ctx } from './src/state.js';
import { bus, stopSync, resetStatus, setGenerating } from './src/sync.js';
import { createPhone, openPhone, phone, render, scheduleRender, onChatChanged, refresh, forget } from './src/ui/phone.js';
import { createSettings } from './src/ui/settings.js';

const LOG = '[Phone]';
const APPS = ['messages', 'gallery', 'map', 'timeline', 'calendar', 'notes', 'screenshots'];

function addMenuButton() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return;
    const item = document.createElement('div');
    item.id = 'sph_wand';
    item.className = 'list-group-item flex-container flexGap5';
    item.innerHTML = '<div class="fa-solid fa-mobile-screen-button extensionsMenuExtensionButton"></div><span>Phone</span>';
    item.addEventListener('click', () => openPhone());
    menu.appendChild(item);
}

function registerCommand() {
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, ARGUMENT_TYPE } = ctx();
    if (!SlashCommandParser?.addCommandObject) return;
    const options = ['open', 'close', 'toggle', 'refresh', ...APPS];
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'phone',
        helpString: 'Phone: <code>/phone</code> opens it; also <code>close</code>, <code>toggle</code>, <code>refresh</code>, or an app: <code>messages</code>, <code>gallery</code>, <code>map</code>, <code>timeline</code>, <code>calendar</code>, <code>notes</code>, <code>screenshots</code>.',
        unnamedArgumentList: [SlashCommandArgument.fromProps({
            description: options.join(', '),
            typeList: [ARGUMENT_TYPE.STRING],
            isRequired: false,
            enumList: options,
        })],
        callback: async (_args, value) => {
            const v = String(value || 'open').trim().toLowerCase();
            if (v === 'close') phone().close();
            else if (v === 'toggle') { if (phone().isOpen) phone().close(); else openPhone(); }
            else if (v === 'refresh') { openPhone(); await refresh(); }
            else if (v === 'screenshots') openPhone('shots');
            else if (APPS.includes(v)) openPhone(v);
            else openPhone();
            return '';
        },
    }));
}

jQuery(async () => {
    try {
        createPhone();
        addMenuButton();
        registerCommand();
        await createSettings({ open: () => openPhone() });
        bus.addEventListener('change', render);

        const { eventSource, eventTypes: et } = ctx();
        eventSource.on(et.CHAT_CHANGED, () => { stopSync(); resetStatus(); onChatChanged(); });
        // Swipes, edits and deletes change what the phone shows straight away: anything read from
        // an older version of a message stops showing until that version comes back.
        for (const t of ['MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_EDITED', 'MESSAGE_UPDATED', 'MESSAGE_RECEIVED', 'MESSAGE_SENT',
            'CHARACTER_MESSAGE_RENDERED', 'USER_MESSAGE_RENDERED', 'MORE_MESSAGES_LOADED', 'GENERATION_ENDED']) {
            if (et[t]) eventSource.on(et[t], scheduleRender);
        }
        eventSource.on(et.GENERATION_STARTED, (type, _o, dryRun) => { if (!dryRun && type !== 'quiet') setGenerating(true); });
        for (const t of ['GENERATION_ENDED', 'GENERATION_STOPPED']) if (et[t]) eventSource.on(et[t], () => setGenerating(false));
        if (et.WORLDINFO_UPDATED) eventSource.on(et.WORLDINFO_UPDATED, () => forget('notes'));

        if (phone().wasOpen()) openPhone();
        console.log(`${LOG} ready`);
    } catch (err) {
        console.error(`${LOG} failed to start`, err);
        toastr.error(`Phone failed to start: ${err.message}`);
    }
});
