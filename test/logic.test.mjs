// Tests for the pure logic. Sample story is made up (Mara and Sam).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/logic.js';

const reply = (mes, extra = {}) => ({ name: 'Mara', is_user: false, mes, swipes: [mes], swipe_id: 0, swipe_info: [{ extra: {} }], extra });
const user = (mes) => ({ name: 'Sam', is_user: true, mes, extra: {} });
const read = (msg, found) => { msg.extra[L.EXTRA] = L.makeRead(msg, found, L.fingerprint(msg.mes)); return msg; };

test('fingerprint is stable and changes with the text', () => {
    assert.equal(L.fingerprint('abc'), L.fingerprint('abc'));
    assert.notEqual(L.fingerprint('abc'), L.fingerprint('abd'));
    assert.match(L.fingerprint(''), /^[0-9a-f]{8}$/);
});

test('scene line', () => {
    const s = L.parseScene('<scene>Thursday, 5 December 2024 | 23:12 | Lantern Café | Rain, 8°C</scene>\nShe typed.');
    assert.deepEqual(s, { date: 'Thursday, 5 December 2024', time: '23:12', place: 'Lantern Café', weather: 'Rain, 8°C' });
    assert.equal(L.parseScene('no scene'), null);
});

test('story text drops trackers and keeps HTML words', () => {
    const t = L.storyText('<scene>Thu | 23:12 | Café | Rain</scene>\nHer phone buzzed.\n```html\n<div class="phone"><p>are you still up?</p></div>\n```\n<details>Tracker=\n[IMPORTANT STRINGS: x]</details>');
    assert.match(t, /^\[Scene: Thu \| 23:12 \| Café\]/);
    assert.match(t, /are you still up\?/);
    assert.doesNotMatch(t, /Tracker|<div|```|Rain/);
});

test('batches respect size and characters', () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ n: i, text: 'x'.repeat(10) }));
    assert.deepEqual(L.planBatches(items, 3).map(b => b.length), [3, 3, 1]);
    assert.deepEqual(L.planBatches(items, 30, 25).map(b => b.length), [2, 2, 2, 1]);
});

test('sync prompt names both people and the batch', () => {
    const m = L.buildSyncMessages({ items: [{ n: 4, name: 'Mara', text: 'hi' }], context: [{ n: 3, name: 'Sam', text: 'yo' }], char: 'Mara', user: 'Sam', knownPlaces: ['Café'] });
    assert.match(m[0].content, /between Sam and Mara/);
    assert.match(m[1].content, /#4 Mara:\nhi/);
    assert.match(m[1].content, /background only[\s\S]*#3 Sam/);
    assert.match(m[1].content, /Known places so far: Café/);
});

test('results are cleaned and limited to the batch', () => {
    const raw = { messages: [
        { n: 4, texts: [{ from: 'char', text: ' hi ' }, { from: 'bob', text: 'no' }, { from: 'user', text: '', photo: '' }], places: [{ who: 'user', place: 'Home' }, { who: 'x', place: 'Y' }] },
        { n: 99, texts: [{ from: 'char', text: 'outside' }] },
        { n: '5', texts: [{ from: 'USER', text: '', photo: 'a cat' }] },
    ] };
    const r = L.cleanSyncResult(raw, [4, 5]);
    assert.deepEqual(r.get(4).texts, [{ from: 'char', text: 'hi', photo: '' }]);
    assert.deepEqual(r.get(4).places, [{ who: 'user', place: 'Home' }]);
    assert.deepEqual(r.get(5).texts, [{ from: 'user', text: '', photo: 'a cat' }]);
    assert.equal(r.has(99), false);
});

test('texts come from the current version only; hand edits survive', () => {
    const a = read(reply('<scene>Tue 3 Dec | 18:04 | Flat | Rain</scene> text one'), { texts: [{ from: 'char', text: 'did you take my umbrella' }], places: [] });
    const b = user('borrowed it');
    read(b, { texts: [{ from: 'user', text: 'borrowed. not a monster' }], places: [] });
    const chat = [a, b];
    let t = L.collectTexts(chat);
    assert.deepEqual(t.map(x => [x.from, x.text, x.date, x.time]), [['char', 'did you take my umbrella', 'Tue 3 Dec', '18:04'], ['user', 'borrowed. not a monster', 'Tue 3 Dec', '18:04']]);

    // A swipe: new text, old record still attached -> its texts stop showing.
    a.mes = '<scene>Tue 3 Dec | 18:04 | Flat | Rain</scene> a different swipe';
    t = L.collectTexts(chat);
    assert.equal(t.length, 1);
    assert.deepEqual(L.unreadIndexes(chat), [0]);

    // Swiping back brings them back with no new read.
    a.mes = '<scene>Tue 3 Dec | 18:04 | Flat | Rain</scene> text one';
    assert.equal(L.collectTexts(chat).length, 2);
    assert.deepEqual(L.unreadIndexes(chat), []);

    // Hidden and added texts are kept by a later read.
    const id = L.collectTexts(chat)[0].id;
    a.extra[L.EXTRA].hidden = [id];
    a.extra[L.EXTRA].added = [{ from: 'user', text: 'missed one', photo: '' }];
    a.extra[L.EXTRA] = L.makeRead(a, { texts: [{ from: 'char', text: 'did you take my umbrella' }], places: [] }, L.fingerprint(a.mes));
    t = L.collectTexts(chat);
    assert.equal(t.find(x => x.text === 'did you take my umbrella').hidden, true);
    assert.equal(t.find(x => x.text === 'missed one').manual, true);
});

test('hidden (Memory Books) messages still count; system and empty ones do not', () => {
    assert.equal(L.isStoryMessage({ mes: 'x', is_system: true }), true);
    assert.equal(L.isStoryMessage({ mes: 'x', is_system: true, extra: { type: 'narrator' } }), false);
    assert.equal(L.isStoryMessage({ mes: '', extra: { spicyapi: true } }), false);
    const pending = { mes: 'x', swipes: ['x'], swipe_id: 1 };
    assert.deepEqual(L.unreadIndexes([pending]), []);
});

test('places: newest model place per person; unread messages fall back to the scene', () => {
    const a = read(reply('<scene>Thu | 22:00 | Flat | Clear</scene> she left'), { texts: [], places: [{ who: 'char', place: 'Lantern Café' }, { who: 'user', place: 'Home' }] });
    const b = reply('<scene>Thu | 23:30 | Lantern Café | Rain</scene> not read yet');
    let p = L.collectPlaces([a]);
    assert.equal(p.people.char.place, 'Lantern Café');
    assert.equal(p.people.user.place, 'Home');
    assert.equal(p.people.user.source, 'model');
    p = L.collectPlaces([a, b]);
    assert.equal(p.people.user.place, 'Lantern Café');
    assert.equal(p.people.user.source, 'scene');
    assert.deepEqual(p.known, ['Flat', 'Lantern Café', 'Home']);
});

test('timeline keeps changes only and groups by day', () => {
    const chat = [
        reply('<scene>Tue | 18:00 | Flat | Rain</scene>'), user('ok'),
        reply('<scene>Tue | 18:00 | Flat | Rain</scene>'), reply('<scene>Tue | 19:30 | Park | Rain</scene>'), reply('<scene>Wed | 09:00 | Office | Sun</scene>'),
    ];
    const rows = L.collectTimeline(chat);
    assert.deepEqual(rows.map(r => r.index), [0, 3, 4]);
    assert.deepEqual(L.groupBy(rows, 'date').map(g => [g.key, g.rows.length]), [['Tue', 2], ['Wed', 1]]);
});

test('calendar sources', () => {
    const lines = L.importantStrings('Story.\n<details>Tracker=\n[Mara : hoodie]\n\n[IMPORTANT STRINGS:\n- Dinner Friday 19:00 (agreed)\n- Gym every Monday]\n</details>');
    assert.deepEqual(lines, ['Dinner Friday 19:00 (agreed)', 'Gym every Monday']);
    assert.deepEqual(L.importantStrings('no tracker'), []);
    const plans = L.notebookPlans([
        { page: 'deals', id: 'a', status: 'open', title: 'Pub quiz bet', note: 'Loser buys chips' },
        { page: 'plans', id: 'b', status: 'done', title: 'Old plan' },
    ]);
    assert.deepEqual(plans, ['Pub quiz bet — Loser buys chips (open)']);
    const cal = L.cleanCalendar({ events: [{ date: '2024-12-13', time: '19:00', title: 'Dinner' }, { date: 'Friday', title: 'bad' }, { date: '2024-12-09', title: 'Gym' }], undated: [{ title: 'Trip' }, {}] });
    assert.deepEqual(cal.events.map(e => e.title), ['Gym', 'Dinner']);
    assert.deepEqual(cal.undated, [{ title: 'Trip', note: '' }]);
    assert.match(L.buildCalendarMessages({ today: 'Thu 5 Dec, 23:12', plans: ['x'], char: 'Mara', user: 'Sam' })[1].content, /Current story date and time: Thu 5 Dec, 23:12/);
});

test('calendar key ignores the time of day', () => {
    assert.equal(L.calendarKey(['Dinner'], 'Thu 5 Dec'), L.calendarKey(['Dinner'], ' Thu 5 Dec '));
    assert.notEqual(L.calendarKey(['Dinner'], 'Thu 5 Dec'), L.calendarKey(['Dinner'], 'Fri 6 Dec'));
    assert.notEqual(L.calendarKey(['Dinner'], 'Thu 5 Dec'), L.calendarKey(['Dinner', 'Gym'], 'Thu 5 Dec'));
});

test('place book groups rooms into buildings', () => {
    const names = ["Edinburgh, Rayan's Living Room (1F1, 30 Forbes Road)", "Edinburgh, Rayan's Bedroom", 'The Meadows'];
    const m = L.buildPlacesMessages({ names, buildings: [{ name: "Isla's flat", area: 'Marchmont, Edinburgh' }], char: 'Isla', user: 'Rayan' });
    assert.match(m[0].content, /story about Isla and Rayan/);
    assert.match(m[1].content, /Known buildings so far:\n- Isla's flat \(Marchmont, Edinburgh\)/);
    const found = L.cleanPlaces({ places: [
        { name: names[0], building: "Rayan's flat", room: 'living room', address: '30 Forbes Road, Edinburgh', area: 'Bruntsfield, Edinburgh' },
        { name: names[1].toUpperCase(), building: "Rayan's flat", room: 'bedroom' },
        { name: 'Not asked', building: 'x' }, { name: 'The Meadows', building: '' },
    ] }, names);
    assert.equal(found.size, 2);
    const book = Object.fromEntries(found);
    assert.deepEqual(L.resolvePlace(names[1], book), { building: "Rayan's flat", key: "rayan's flat", room: 'bedroom', address: '', area: '' });
    assert.equal(L.resolvePlace('The Meadows', book).building, 'The Meadows');
    const b = L.buildingsFrom(names, book);
    assert.deepEqual(b.map(x => [x.name, x.address]), [["Rayan's flat", '30 Forbes Road, Edinburgh'], ['The Meadows', '']]);
    assert.deepEqual(L.geoQueries(b[0]), ['30 Forbes Road, Edinburgh', 'Bruntsfield, Edinburgh']);
    assert.deepEqual(L.geoQueries(b[1]), []);
});

test('status bar time and day from scene lines', () => {
    assert.equal(L.clockOf('Afternoon 12:23'), '12:23');
    assert.equal(L.clockOf('7.05pm'), '7:05 pm');
    assert.equal(L.clockOf('Evening'), '');
    assert.equal(L.shortDate('Sunday, October 18'), 'Sun 18 Oct');
    assert.equal(L.shortDate('Thursday, 5 December 2024'), 'Thu 5 Dec');
    assert.equal(L.longDate('Friday the 13th of May'), 'Friday 13 May');
    assert.equal(L.shortDate('Day 3'), 'Day 3');
    assert.equal(L.shortDate('may we go'), 'may we go');
    assert.deepEqual(L.dateParts('Sunday, October 18 2026'), { weekday: 'sunday', day: '18', month: 'october' });
});

test('map spots are stable and spread out', () => {
    const a = L.autoPosition('Lantern Café');
    assert.deepEqual(a, L.autoPosition('lantern  café'));
    const taken = [a];
    for (const n of ['Home', 'Park', 'Office', 'Gym', 'Station']) taken.push(L.autoPosition(n, taken));
    for (const p of taken) { assert.ok(p.x >= 12 && p.x <= 88); assert.ok(p.y >= 12 && p.y <= 86); }
});

test('gallery links pictures to the chat', () => {
    const chat = [reply('a', { media: [{ url: 'user/images/Mara/fire_123.png', title: 'By the fire' }] }), reply('b', { image: '/user/images/Mara/old%20one.jpg' })];
    const m = L.chatMediaIndex(chat);
    assert.deepEqual(m.get('fire_123.png'), { index: 0, prompt: 'By the fire' });
    assert.equal(m.get('old one.jpg').index, 1);
    assert.equal(L.mediaKind('a.webm'), 'video');
    assert.equal(L.mediaKind('a.txt'), null);
});

test('screenshot helpers', () => {
    assert.deepEqual(L.htmlFences('x\n```html\n<div>hi</div>\n```\n```html\n```'), ['<div>hi</div>']);
    assert.doesNotMatch(L.textForShots('<div>a</div><details><div>tracker</div></details>```html\n<div>f</div>\n```'), /tracker|f<\/div>/);
    assert.equal(L.isShotTag('DIV'), true);
    assert.equal(L.isShotTag('scene'), false);
    assert.equal(L.isShotTag('span'), false);
});
