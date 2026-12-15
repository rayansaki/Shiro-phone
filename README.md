# Shiro Phone

A phone for each SillyTavern chat. It shows the story from your side of the screen: the texts you and the character sent each other, their pictures, where you both are, what happened when, what's planned, the chat's memory summaries, and any HTML the model wrote into its replies.

Install: Extensions → Install extension → `https://github.com/rayansaki/Shiro-phone`

Open it from the wand menu ("Phone") or with `/phone`. One-to-one chats only.

## The look

A status bar on every screen shows the story's time and day from the newest scene line (the battery is a prop, always 80%). The home screen has a big story clock, where you are, the latest text, and the apps, with Messages, Gallery, Map and Calendar in the dock; the Calendar icon shows the story's date. App icons are original drawings.

**Wallpaper** (Settings app, per chat): choose a picture from the Gallery or upload one. It's shrunk to phone size (longest side 1280 px, JPEG) and saved in SillyTavern's images under a "Shiro Phone" folder, not in the chat file and not in the character's gallery. Replacing or removing it deletes the old file. A slider darkens it so the text stays readable.

## The apps

| App | Where it comes from | Model? |
|---|---|---|
| Messages | Texts found in the chat by the model. Spoken lines, calls and letters are left out. | Yes |
| Map | Where each of you is now (the newest place the model found; messages not read yet use their scene line). Rooms are grouped into buildings by the model, once per place name. Drawn map: every building is a dot you can drag. Real map (per chat): OpenStreetMap (darkened), with each building's address looked up once and saved; places with no address go on the map at their area, or in a "Not on the map" list. | Yes |
| Calendar | Plans put on dates by the model. Plans come from the Shiro Notebook when it's on for the chat, otherwise from the tracker's IMPORTANT STRINGS. | Yes |
| Gallery | The character's picture folder: the same one SillyTavern's Gallery shows, where SpicyAPI saves pictures. Pictures used in this chat link back to their message and prompt. | No |
| Timeline | The scene lines (`<scene>day, date \| time \| place \| weather</scene>`), one row per change of time or place. | No |
| Notes | Memory Books summaries from the chat's memory lorebook, newest first. Quick Memory's "Standing facts" entry is left out. | No |
| Screenshots | HTML blocks the model wrote inside replies (letters, signs, phone screens), shown as they looked. Trackers, scene chips and the Notebook are left out. | No |

## When it reads

Only when the phone opens (can be switched off) or when you press Refresh. Never after a turn on its own, and it never adds anything to your main prompt.

- The first time, it reads the whole chat in batches; after that, only messages it hasn't read. Above a set number of messages it asks first.
- Trackers are cut out before anything is sent.
- Hidden messages (Memory Books) are read too.
- The newest reply is included. Whatever was found in a message is tied to that exact version: swipe, edit or delete it and those texts and places go at once; the new version is read on the next Refresh. Swiping back brings the old ones back without another call.
- A reply still being written is left for the next Refresh.

## Fixing mistakes

Tap a text to remove it (removed texts can be shown again) or go to its message. The + button adds a text the model missed, tied to a message number.

## Settings (Extensions → Shiro Phone)

- **Model:** a connection profile. Only its API, model and key are used, with the extension's own prompt. A cheap, fast model is enough.
- **Reasoning, Max tokens, Messages per batch, Ask before reading more than…**
- **Read new messages when the phone opens.**

## Where data is kept

- What was found in a message: in that message's data (and its swipe's), under `shiro_phone`.
- Wallpaper, map spots, map style, place groups, address lookups, the calendar and the last refresh time: in the chat's metadata, under `shiro_phone`.
- Settings: in extension settings, under `shiro_phone`.

## Real map

The real map uses [Leaflet](https://leafletjs.com) (included in `lib/leaflet`, BSD-2 licence), map data and tiles © OpenStreetMap contributors (darkened in the browser), and OpenStreetMap's Nominatim address search (one search per second; results are saved in the chat, so each address is searched once). If the direct search is blocked, it goes through SillyTavern's CORS proxy (`enableCorsProxy`). OpenStreetMap requires a Referer, which SillyTavern normally hides; the map's requests send only the site's address.

## Tests

`npm test` runs the logic tests. The full run against a pretend SillyTavern needs jsdom first: `npm install --no-save jsdom`.
