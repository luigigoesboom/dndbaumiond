# DnD Baumiond

A D&D Beyond–style 5e character sheet for my table: a Windows desktop app (React + Vite UI in a
[Tauri 2](https://tauri.app) window, the 5e SRD (2014 **and** 2024 rules) compiled in) that talks to a
small multiplayer server (`server/`: Rust, axum, SQLite) with accounts, campaigns, DM/player roles and
a shared roll log. The same app also runs in a browser, served by that server.

## Requirements

- Node.js **22.18+** (Vite, TypeScript, tests).
- Rust (stable, MSVC toolchain) and the Microsoft C++ build tools. WebView2 ships with Windows 11.
- No Tauri CLI and no `@tauri-apps/*` packages: plain `cargo` builds the app, and the page talks to
  Rust through the global API Tauri injects (`withGlobalTauri`).

## Getting started

```bash
npm install
cargo fetch --manifest-path src-tauri/Cargo.toml
cargo fetch --manifest-path server/Cargo.toml
npm run dev
```

`npm run dev` starts Vite on http://localhost:5173, a local server on http://localhost:8787 (its own
`data/server-dev.sqlite`) and `cargo run`s the desktop window, which loads Vite with hot reload. Rust
changes need a restart. Closing the window stops everything. `node scripts/dev.ts web server` runs
just some of them.

- Release builds: `npm run build` → `src-tauri/target/release/dndbaumiond.exe` (the app, one file);
  `npm run build:server` → `server/target/release/dnd-server(.exe)`.
- Tests: `npm test` (Node's test runner, then both crates' `cargo test`) and `npm run typecheck`.

## Multiplayer server

Everyone connects to one server, **https://dnd.baumiweb.org**, with either client:

- **The exe:** download the latest from
  https://dnd.baumiweb.org/download/DnD-Baumiond.exe (the web login page links to it).
  `.github/workflows/release-app.yml` rebuilds it on GitHub's Windows machines after every push to `main`
  that changes the app, and the runner in the server's container copies it to
  `/var/lib/dnd-server/downloads/`, where the server serves it, so the link works with a private repo too.
  To publish it without a code change: **Actions → Build the app → Run workflow**. It isn't code-signed, so Windows SmartScreen asks once ("More info"
  → "Run anyway"). After that the exe **updates itself**: it checks `/download/latest.json` (written by
  the workflow: build id + SHA-256) at start and every 30 minutes, offers "Update now", downloads the new
  exe, checks its SHA-256, saves pending edits, swaps its own file (the old one becomes `.old` and is
  tidied up on the next start) and restarts (`src/Updater.tsx`, `commands::install_update`). Files the
  app downloads itself aren't marked as from the internet, so SmartScreen doesn't ask again. Only
  builds from the workflow (stamped with `VITE_BUILD_ID`) update; local builds never do. The address is built in (`SERVER` in `src/server.ts`); there's no field to change it. A
  development build (`npm run dev`) talks to the local server on http://localhost:8787 instead. The
  exe's CSP (`src-tauri/tauri.conf.json`) only allows those two, so changing the address means
  changing both and rebuilding.
- **A browser:** open https://dnd.baumiweb.org. It's the same app, baked
  into the server binary. Differences: exporting a character is an ordinary browser download, and
  closing a tab with unsaved edits asks first.

- **Players:** you click your name (the login screen lists everyone) and type your **PIN** (4–8 digits),
  or type a new name and choose a PIN to join. Players from before PINs existed choose theirs at their next
  login. Wrong PINs are slowed down, and five in a row lock that name for 15 minutes. **Change PIN** is
  on the character list; the admin's **Players** list resets a forgotten one, and can **remove** a player (their characters go to another player, or are deleted with them; campaigns they ran alone get a new DM). Optionally the server also
  has **one table password everyone shares** (`DND_PASSWORD`), asked once per computer. The first player
  on a new server is admin and owns every character already in the database.
- **Out on the internet:** put it behind HTTPS (e.g. a Cloudflare Tunnel) and set a long table password.
  The PINs keep people from playing as each other, but they're short, so the table password is what
  keeps strangers out.
- **Campaigns:** anyone can start one (and is its DM) or join one with its invite code. DMs see the invite code,
  make a new one, promote/demote DMs, remove members, rename and delete.
- **Characters:** owners play as many as they like, each in at most one campaign. The owner and the
  campaign's DMs edit; the rest of the party sees the sheet read-only; nobody else sees it. Only the owner
  deletes. Saves carry a version, so a DM and a player editing at once get a "Load theirs / Keep mine"
  choice instead of silently losing an edit; other people's saves show up live.
- **Rolls** on a campaign character's sheet go to the whole table's roll log, live.
- **Libraries** (custom classes, spells, Class info) are shared: everyone reads, the admin and DMs edit
  (players don't see the edit buttons).
- **Notebooks** (OneNote-style): every character has one (the sheet's Notes tab, or full screen), and every
  campaign has one per member (the DM's handouts). Coloured **sections** with icons hold **pages** (with
  subpages); pages are rich text: headings and sizes, colours and highlights, alignment, lists and
  checklists, tables, callout boxes (note / warning / secret / done), quotes, links, and **pictures placed
  in the text** (paste or drop them, resize, float left/right with text wrapping, captions). Type **/** for a
  quick-insert menu; new pages can start from templates (session log, NPC, location, quest, shop, handout).
  Search covers titles and text. Sections are private, even from the DM and the admin, until their author
  **shares the section** with chosen campaign members or everyone; they then read every page in it (pages
  added later too) and see changes live, with a pop-up and unread counts. Only the author edits. The editor
  is TipTap (`src/notes/`), loaded only when a notebook opens; pictures are only readable by people who can
  see a page, sheet or Class info using them.
- **Character builder:** "New character" opens a step-by-step builder like D&D Beyond's (`src/builder/`,
  rules in `shared/builder.ts`): name, picture, rules, level and campaign; class (cards with Hit Die, main
  abilities, saves, features, skill picks, subclass); background; race / species (and subrace); ability
  scores by standard array, point buy, 4d6 rolls or by hand, with a suggestion for the class and the 2024
  background +2/+1; languages, alignment, personality and backstory; then a review with HP, AC, saves and
  skills. The draft is kept if you leave; "skip the builder" still gives a blank sheet.
- **Levelling up:** "Level up" on the sheet shows what the next level brings (hit points by average or a
  rolled die, new class features, a higher proficiency bonus, new spell slots and spells to learn) and
  asks for the choices: an ability score improvement (+2, +1/+1, or a feat) and the subclass when it's
  due. Rules in `shared/levelUp.ts`.
- **Equipment:** SRD armour, weapons, gear and packs (`shared/equipment.ts`). "From the gear list" on the
  Inventory tab adds them; weapons can add their attack (to-hit and proficiency worked out). AC can be
  **Auto**: worked out from the equipped armour and shield, including Unarmored Defense (click the label
  under the AC shield to switch; existing characters stay typed in). The builder has an equipment step
  with a suggested kit per class.
- **Party & initiative:** each campaign's party screen shows every character (HP bar with quick damage /
  heal, AC, initiative, passives, spell slots, conditions, death saves), live. The DM runs initiative
  there: the party joins, monsters are added in batches with HP and AC (and can be hidden from the
  players), everyone rolls, and "Next turn" steps through rounds. Players see a banner on their sheet
  ("It's your turn!", "you're next") and can roll their own initiative (`server/src/party.rs`).
- **A little colour:** classes have colours (portraits and the class name), campaigns get one each.
- **Character pictures:** click the portrait at the top of a sheet, or drop / paste an image onto it. It
  shows on the sheet and in the character list, and goes along in exports.

Running it on a server (it needs no Node, just the binary):

```bash
# on the server, in a checkout of this repo
npm ci && npm run build:server   # builds the web client into dist/, then the server with it baked in
DND_DB_PATH=/srv/dnd/dnd.sqlite DND_ADDR=0.0.0.0:8787 DND_PASSWORD='pick-one' ./server/target/release/dnd-server
```

- `DND_DB_PATH` (default `data/dnd.sqlite`), `DND_ADDR` (default `0.0.0.0:8787`), `DND_PASSWORD`
  (optional shared table password; leave it out for no password).
- To bring your existing characters along, copy your desktop `%APPDATA%\dev.dndbaumiond.sheet\dnd.sqlite`
  to `DND_DB_PATH` **before** anyone logs in; the first player then owns them.
- Backup = copy `dnd.sqlite` (the server folds its write-ahead log back in at start and stop).
- Friends outside your home network: a VPN like Tailscale, or HTTPS through a Cloudflare Tunnel (see above).
- `GET /api/health` answers `ok`.
- Hosting it on Proxmox with automatic deploy on every push to `main`: see [deploy/README.md](deploy/README.md).

## What the sheet does

- **SRD pickers** (Manage): class, race/species (+ subrace/lineage), background. Picking fills in
  saving throws, hit die, spellcasting ability, spell-slot table, speed, race ability bonuses (2014), languages,
  armor/weapon proficiencies and background skills. Changing race or background swaps out what the old one
  granted; your own bonuses (feats, ASIs) live in a separate row the pickers never touch. Everything stays editable; "Custom…" for homebrew.
- **Ruleset per character**: 2014 or 2024 SRD; terminology follows it (Race vs Species).
- **Click to roll**: every bonus (checks, saves, skills, initiative, attacks, damage, spell attack, hit dice).
  Adv/Dis (next to the d20 button) applies to the next d20 only; tap the d20 for the roll history.
- **Spells**: browse the SRD list (filtered to your class), add, prepare, cast (spends a slot), or type in
  custom spells. Slots auto-fill from the class table; "Adjust slot counts" for anything else.
- **Tracking**: HP with damage/heal (temp HP first), hit dice, death saves, 15 SRD conditions with rules
  text, exhaustion, inspiration, short and long rest (2014: half your hit dice back; 2024: all).
- Equipment with coins and carrying capacity; proficiencies & languages; class/race/background features
  derived from the SRD; personality, appearance, notes.
- **Custom classes** (My Characters → Custom classes): homebrew or classes from books you own, entered as
  JSON from a template (hit die, saves, spellcasting, slot table, features + descriptions per level,
  limited-use resources, class spells). Stored in SQLite and listed under
  "Your classes" in the class picker.
- **Custom spells** (My Characters → Custom spells): spell collections as JSON (one per book works well),
  each spell tagged with the classes that can learn it (empty = everyone). They appear in the spell browser
  with a source tag.
- **Limited use** trackers (Actions tab): class resources sync with level; add your own for items/feats.
  Short rest ("Finish short rest") and long rest recharge them.
- **Companions** tab: tamed monsters, pets, familiars, steeds with AC, HP, speed, abilities and attacks to roll,
  plus a picture of each one's stat sheet (paste with Ctrl+V, drop, or choose a file; click it for full size).
- **Autosave**: one save in flight at a time, retried on failure; closing the window waits for pending edits.
- D&D Beyond-style dark layout: ability boxes, saves/senses/skills columns, AC shield, tabbed
  Actions / Spells / Inventory / Features & Traits / Background / Notes, floating d20 with roll toasts.

## Layout

```
src-tauri/            The desktop shell (Rust)
  src/main.rs          Window, DB path, close handshake, command registration
  src/db.rs            SQLite connection + migrations (PRAGMA user_version)
  src/commands.rs      Characters, JSON libraries, images, embedded SRD files, exports
  src/seed.rs          Adds the built-in content (content/) to every install
  build.rs             Bakes content/ into the exe
  tauri.conf.json      Window + build config; capabilities/: permissions; icons/: app icon
shared/              Rules and data shapes (TypeScript)
  character.ts         Character document, defaults, normalizeCharacter() (runs on every load/save)
  rules.ts             Modifiers, proficiency, skills, saves, spell DC, HP, rests (derived, never stored)
  srd.ts / srdApply.ts SRD catalog types; applying class/race/background picks
  srdBuild.ts          Reshape raw SRD JSON into catalogs
  customClass.ts       Custom class JSON format, template, validation
  customSpells.ts      Spell collection JSON format, template, validation
  classInfo.ts         Class info documents (book pages as pictures)
  familiars.ts         Bespoke familiars: stat blocks + improvement trees
  companionTraining.ts Tamer companion improvements: what's allowed, and the numbers they add up to
  characterExport.ts   Character export/import file format
  dice.ts              Dice notation parser + crypto-random roller
  id.ts / validate.ts  newId(), small validation helpers
src/
  App.tsx              Hash routing (#/character/:id, #/classes, #/spells)
  CharacterList.tsx    "My Characters"
  JsonLibraryPage.tsx  Custom classes / Custom spells pages (JSON editor)
  desktop.ts           Tauri bridge: invoke(), onAppClose()
  api.ts / srd.ts      Data access over Rust commands; cached SRD catalog hooks
  roll/                Roll context (dice state) + floating d20 / roll log
  sheet/               The character sheet: header + drawers, boxes, tabs, useCharacterDoc (load/autosave),
                       CompanionPicture (pasted stat-sheet pictures)
content/             Built-in content every install starts with (baked into the exe, see below)
  classes/*.json       Custom classes (Tamer, with its four Training Paradigms as subclasses)
  spells/*.json        Spell collections (Appendix B, Chapter 13)
  class-info/<name>/   info.json (name + page order) and the page pictures
scripts/dev.ts       Runs Vite + the desktop app together
scripts/export-content.ts  Copies classes / spells / Class info from your app database into content/
tests/               node:test suites for rules, dice, normalization, SRD picks, custom content
srd/raw/2014|2024    Raw SRD JSON from 5e-bits/5e-database (see srd/ATTRIBUTION.md)
public/fonts/        Barlow + Barlow Condensed (OFL)
```

## Built-in content

`content/` holds the classes, spell collections and Class info pages that ship with the app.
`src-tauri/build.rs` bakes every file in it into the exe, and on start-up `src-tauri/src/seed.rs` adds
them to the database. Characters are never part of it.

- A new install gets all of it.
- If a later version of the app ships changed content, copies you haven't edited are updated. Your edits
  are kept, and anything you deleted isn't added back. `builtin_seed` records what was last written.

To update it after adding or changing content in the app, run `npm run export-content`. That writes
your database's classes, spells and Class info into `content/`, leaving out the "My spells" test
collection. Then check `git diff`, run `npm test` (it validates every file), and rebuild.

## Data model

One row per character (with `owner_id` and `campaign_id` on the server); the whole sheet is a JSON document in `characters.data`.
`name`, `race`, `class_name`, `level` are SQLite **generated columns** extracted from the JSON.
Pictures live in their own `images` table (as `data:` URLs); a companion stores only `imageId`, so the
character document stays small. Big pictures are scaled down to 2400 px before saving.
SRD reference data is not stored in SQLite: it is read-only, compiled into the exe from `srd/raw`.

To add a field: extend `Character` + `defaultCharacter()` in `shared/character.ts`.
`normalizeCharacter()` fills it in for old rows, so most changes need no migration.

## Server commands

`POST /api/rpc/{command}` with the arguments as JSON and `Authorization: Bearer <token>` (see
`server/src/rpc.rs` for who may do what). Besides the commands below: `auth_status` (also lists every
player's name once the table `password` is right), `auth_login` (`username`, plus `password` if set), `auth_logout`, `auth_me`; `campaigns_list`, `campaign_create`,
`campaign_join`, `campaign_leave`, `campaign_rename`, `campaign_delete`, `campaign_new_code`,
`campaign_kick`, `campaign_set_role`; `character_set_campaign`; `rolls_recent`, `roll_post`.
Live events (`refresh`, `character`, `roll`) come over the WebSocket at `/api/live`.

## Rust commands

The desktop side keeps the SRD files, exports to Downloads and the close handshake; the character and
library commands below now run on the server (same names and arguments; `character_update` also takes
the `version` the edit was based on and answers 409 when it's stale). The offline commands are still in
`src-tauri/` but the app doesn't call them any more.

Servers only store documents. Normalizing characters, validating custom
content and reshaping the SRD stay in TypeScript (`src/api.ts`, `src/srd.ts`, `shared/`), so the rules
live in one language. Errors come back as `{ status, error }` with HTTP-style codes.

| Command              | Arguments                          | Notes |
|----------------------|------------------------------------|-------|
| `characters_list`    |                                    | summary columns, newest first |
| `character_get`      | `id`                               | 404 if missing |
| `character_create`   | `data`                             | |
| `character_update`   | `id, data`                         | replaces the stored sheet |
| `character_delete`   | `id`                               | |
| `library_list` / `library_create` / `library_update` / `library_delete` | `library` (`custom_classes` \| `spell_collections`), `id`, `data` | custom classes and spell collections |
| `image_save` / `image_get` / `image_delete` | `dataUrl` / `id` | pictures (`data:image/...`) |
| `srd_files`          | `ruleset, names[]`                 | raw 5e-bits JSON text, embedded in the exe |
| `close_window`       |                                    | close handshake: on close the shell emits `close-requested`, the page flushes saves, then calls this (3 s fallback) |

## Ideas / next steps

- Multiclassing (`classes: { name, level }[]`)
- Class resources (rage, ki, sorcery points) from the SRD `class_specific` level data
- Equipment from the SRD (weapons → attacks, armor → AC)
