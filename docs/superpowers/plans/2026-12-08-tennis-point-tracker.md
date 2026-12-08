# Tennis Point Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A free installable web app that scores tennis points (singles and doubles) from Apple Watch Now Playing buttons and calls the score aloud with pre-recorded clips, even with the phone locked.

**Architecture:** Plain ES modules, no build step, no framework, no server. A pure scoring engine (`engine.js`) feeds a call builder (`calls.js`) that returns clip ids; a browser audio layer (`audio.js`) plays those clips through one looping `<audio>` element registered with the Media Session API; `main.js` wires inputs to engine to audio to UI and persists state in localStorage. Served as static files and installed via Add to Home Screen.

**Tech Stack:** Vanilla JS (ES modules), `node --test` for unit tests, macOS `say` + `afconvert` to generate clips, service worker + web manifest, GitHub Pages for hosting.

**Spec:** `docs/superpowers/specs/2026-12-08-tennis-point-tracker-design.md`

## Global Constraints

- No native app, no App Store, no server, no accounts, no stats beyond the score.
- Free to run and to install: open a link, Safari Share, Add to Home Screen. Works offline after first load.
- Watch Now Playing mapping: Previous = point Player 1, Next = point Player 2, Play/Pause = undo. Also `seekbackward` = Player 1, `seekforward` = Player 2.
- Calls are pre-recorded m4a (AAC) clips, never live `speechSynthesis` (silent when the phone is locked). Voice: macOS `Samantha` (en_US).
- Players are called "Player one" and "Player two".
- Scoring options: singles or doubles; ad or no-ad (deciding point at deuce); best of 1, 3 or 5 sets; 6 games per set; tiebreak at 6-6 to 7 win by 2; final set is one of tiebreak, super tiebreak to 10 (win by 2), or play on (advantage set).
- Calls name the server's score first. Examples: "Fifteen love", "Deuce", "Advantage Player one", "Game Player one. Games, 3 2.", "Set Player one. Sets, 1 0.", "Game, set, match, Player one.", tiebreak "Five three", "Change ends", undo says "Undo" then the restored score.
- The page keeps a near-silent audio loop playing, holds a screen wake lock, and restarts the loop if the OS pauses it. Audio state, wake lock state and any playback error must be visible on screen.
- State is saved to localStorage after every point; a reload resumes the match.
- The two clip-playback modes from the spike are "swap" (one audio element swaps between the silent loop and clips) and "separate" (second audio element for clips). Default `PLAYBACK_MODE = 'swap'`; Task 5 has the user confirm which worked on their phone.

## Review Focus

1. Rapid taps (several points within one second): the new call must replace the playing/queued call, never stack up or overlap, and the score must stay correct.
2. Undo as the first action (nothing to undo) and undo across a game, set and tiebreak boundary must restore the exact previous state, including server.
3. Page reload or phone app-switch mid-match must resume the exact score, server and settings.
4. A point tapped after the match is won must be ignored, with no call and no state change.
5. Audio failure (clip blocked, 404, locked-screen suspension) must show a visible error and never crash scoring.

---

## File Structure

```
app/index.html            page shell, start-match form, scoreboard, status line
app/style.css             dark, large-tap-target layout
app/engine.js             pure scoring: newMatch, scorePoint, undoPoint, gameState
app/calls.js              match -> ordered clip ids; CLIP_TEXT map (id -> spoken text)
app/storage.js            saveMatch / loadMatch (localStorage), pure given a storage object
app/audio.js              silent loop, clip queue, media session, wake lock, status
app/main.js               wiring: inputs -> engine -> storage -> audio -> UI
app/manifest.webmanifest  PWA manifest
app/sw.js                 service worker, cache-first
app/clips/*.m4a           generated
tools/make-clips.sh       generates app/clips from CLIP_TEXT
tests/engine.test.js
tests/calls.test.js
tests/storage.test.js
tests/clips.test.js       every clip id used by calls has a file
```

The existing `spike/` folder is throwaway reference; do not import from it.

---

### Task 1: Scoring engine, one game

**Files:**
- Create: `app/engine.js`, `tests/engine.test.js`, `package.json` (`{"type":"module","scripts":{"test":"node --test tests/"}}`)
- Run once: `git init` in the project root (it is not a repo yet), add a `.gitignore` containing `node_modules` and `spike/`.

**Interfaces:**
- Produces:
  - `export const defaultSettings = { format: 'singles', noAd: false, sets: 3, gamesPerSet: 6, finalSet: 'tiebreak', firstServer: 0 }` (`format`: `'singles'|'doubles'`; `sets`: 1|3|5; `finalSet`: `'tiebreak'|'super'|'advantage'`; `firstServer`: 0|1 = the serving side).
  - `export function newMatch(settings = defaultSettings): Match`
  - `export function scorePoint(match: Match, side: 0|1): Match` (pure, returns a new object; returns `match` unchanged if `match.winner !== null`).
  - `export function undoPoint(match: Match): Match` (pure; unchanged if no history).
  - `export function gameState(match: Match): GameState`, where `GameState` is `{type:'score', server:'love'|'fifteen'|'thirty'|'forty', receiver: same}` or `{type:'deuce'}` or `{type:'advantage', side:0|1}` or `{type:'tiebreak', server:number, receiver:number}` (numbers are the points of the serving and receiving side).
  - `Match` shape: `{ settings, sets: Array<[number,number]> /* completed sets */, games: [number,number], points: [number,number], tiebreak: boolean, superTiebreak: boolean, server: 0|1, winner: null|0|1, history: Match[] /* prior states, without their own history */, lastEvent: {type:'point'|'game'|'set'|'match', side:0|1, changeEnds:boolean} | null }`.

- [ ] **Step 1: Write failing tests** in `tests/engine.test.js` using `node:test` and `assert`. Names and assertions:
  - `love to fifteen`: after `scorePoint(newMatch(), 0)`, `gameState` is `{type:'score', server:'fifteen', receiver:'love'}` when side 0 serves.
  - `receiver's point shows server first`: with `firstServer: 0`, after `scorePoint(m, 1)`, `gameState` is `{type:'score', server:'love', receiver:'fifteen'}`.
  - `forty-forty is deuce`: three points each gives `{type:'deuce'}`.
  - `advantage then game`: from deuce, side 0 point gives `{type:'advantage', side:0}`; side 0 again wins the game (`games` `[1,0]`, points reset, `lastEvent.type === 'game'`).
  - `advantage lost returns to deuce`.
  - `no-ad: deciding point at deuce wins the game` with `noAd: true`.
  - `server alternates each game` (`server` flips after a game ends).
  - `scorePoint after match winner returns the same object` (use a fabricated `winner: 0`).
- [ ] **Step 2: Run** `npm test`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** engine for points and games only (no sets or tiebreaks yet): points are integers per side; a game is won at 4+ with a 2-point lead (ad) or at 4 with no-ad when level at 3-3 plays one deciding point; `gameState` maps 0/1/2/3 to love/fifteen/thirty/forty from the server's perspective. `scorePoint` pushes the prior state (with `history` removed) onto `history` before changing anything.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: scoring engine for single games`.

### Task 2: Scoring engine, sets, tiebreaks, match, undo

**Files:**
- Modify: `app/engine.js`, `tests/engine.test.js`

**Interfaces:**
- Consumes: Task 1 `Match`, `scorePoint`, `undoPoint`, `gameState`.
- Produces: same signatures. Additionally `lastEvent.changeEnds` is `true` when a game ends with an odd total of games in the current set, and during a tiebreak after every 6th total point.

- [ ] **Step 1: Write failing tests** (helper `play(m, sides)` that applies a list of sides):
  - `set won at 6-4`; `6-5 continues`; `7-5 wins set`.
  - `tiebreak starts at 6-6` (`m.tiebreak === true`), `tiebreak won at 7-5`, `tiebreak needs 2-point lead` (7-6 continues, 8-6 wins), `set score after tiebreak is 7-6`.
  - `tiebreak server rotates: first server serves point 1, other side serves points 2-3, then alternates every two points` (assert `m.server` after each point for 6 points).
  - `server after a tiebreak set is the side that received first in the tiebreak`.
  - `best of 3 ends when a side has 2 sets`, `best of 1 ends after one set`, `winner set and later points ignored`.
  - `final set super tiebreak: at 1-1 sets with finalSet 'super', the third set is a single tiebreak to 10 win by 2` (`superTiebreak` true from 0-0 in games).
  - `final set advantage: no tiebreak at 6-6, play on to a 2-game lead`.
  - `changeEnds true after games 1, 3 and 5 of a set, false after 2, 4`.
  - `doubles setting does not change scoring results` (same sequence, same winner as singles).
  - Review Focus: `undo with nothing to undo returns same match`; `undo after game-winning point restores points, games and server`; `undo after set-winning point restores sets and games`; `undo after tiebreak-winning point restores tiebreak flag and server`; `undo twice restores two points ago`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** set and tiebreak logic in `engine.js`. A tiebreak to 7 (ordinary) or 10 (super), win by 2; ordinary tiebreak triggers at `gamesPerSet`-all. Serve rotation: alternate each game; in tiebreaks the side that serves point 1 changes after every odd-numbered total point (2,3 | 4,5 | ...); after the tiebreak the other side serves first in the next set. Final-set rule applies when the set number equals `settings.sets`. `lastEvent` priority: `match` over `set` over `game` over `point`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: sets, tiebreaks, match end and undo`.

### Task 3: Call builder

**Files:**
- Create: `app/calls.js`, `tests/calls.test.js`

**Interfaces:**
- Consumes: Task 1/2 `Match`, `gameState`.
- Produces:
  - `export function callFor(match: Match): string[]` ordered clip ids to play after a point.
  - `export function undoCallFor(match: Match): string[]` (`'undo'` followed by the current score call).
  - `export const CLIP_TEXT: Record<string,string>` mapping every clip id to its spoken text.
  - Clip ids: `love fifteen thirty forty deuce advantage game set match games sets player-one player-two change-ends undo ready game-set-match` and numbers `n0` through `n20` spoken as the digits (`n0` as "zero", for set/games counts).

- [ ] **Step 1: Write failing tests** with exact expected id arrays:
  - Plain point: server 15-love → `['fifteen','love']`; server love-30 → `['love','thirty']`.
  - Deuce → `['deuce']`; advantage side 0 → `['advantage','player-one']`.
  - Tiebreak 5-3 server first → `['n5','n3']`.
  - Game won by side 0, games now 3-2 (server-agnostic, winner's games first): `['game','player-one','games','n3','n2']`.
  - Set won by side 0, sets 1-0: `['set','player-one','sets','n1','n0']`.
  - Match won by side 0: `['game-set-match','player-one']`.
  - Change ends appended: a game win with `changeEnds` gives `[... 'change-ends']` at the end; a point inside a tiebreak at the 6th point gives `['n3','n3','change-ends']`.
  - `undoCallFor` gives `['undo','fifteen','love']` style.
  - Every id returned across a random 500-point simulated match exists in `CLIP_TEXT`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `callFor` from `match.lastEvent` and `gameState(match)`. For game/set/match events read counts from the completed state (games before reset are in the last completed set or `games`; use the winner's count first).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: spoken call builder`.

### Task 4: Clip generation

**Files:**
- Create: `tools/make-clips.sh`, `tests/clips.test.js`, `app/clips/*.m4a` (generated, committed)

**Interfaces:**
- Consumes: `CLIP_TEXT` from `app/calls.js`.

- [ ] **Step 1: Write failing test** `tests/clips.test.js`: every key of `CLIP_TEXT` has a file `app/clips/<id>.m4a` with size > 1000 bytes.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL (no files).
- [ ] **Step 3: Implement** `tools/make-clips.sh`: it uses `node -e` to print `id|text` lines from `CLIP_TEXT`, then for each runs `say -v Samantha -o <id>.aiff "<text>"` and `afconvert -f m4af -d aac <id>.aiff app/clips/<id>.m4a`, deleting the aiff. Trim leading/trailing silence is not required.
- [ ] **Step 4: Run** `bash tools/make-clips.sh && npm test`. Expected: PASS. Listen to a few clips with `afplay`.
- [ ] **Step 5: Commit** `feat: generated call clips`.

### Task 5: Audio layer, Media Session, wake lock

**Files:**
- Create: `app/audio.js`, `app/test-audio.html` (a bare manual page that imports `audio.js`, with Start, "Play call" buttons)

**Interfaces:**
- Produces:
  - `export const PLAYBACK_MODE = 'swap'` (`'swap'|'separate'`).
  - `export async function startAudio(handlers: {p1:()=>void, p2:()=>void, undo:()=>void}): Promise<void>` — must be called from a tap. Starts the silent loop, requests the wake lock, registers `previoustrack`, `nexttrack`, `seekbackward`, `seekforward`, `play`, `pause` handlers (play/pause both call `handlers.undo` then restart the loop), sets metadata title "Prev = P1 | Next = P2 | Pause = undo".
  - `export function playClips(ids: string[]): void` — cancels whatever is playing/queued and plays the new sequence in order with no overlap; returns the loop to silence afterwards.
  - `export function onStatus(cb: (s:{audio:'playing'|'paused'|'error', wake:boolean, error:string|null}) => void): void`.

- [ ] **Step 1: Implement** by lifting the working pieces from `spike/index.html` (silent WAV generator, swap and separate modes, wake lock with re-request on `visibilitychange`). Clip URLs are `clips/<id>.m4a`. On any play failure set `error` and emit status; never throw into the caller.
- [ ] **Step 2: Manual test** (serve `app/` with `python3 -m http.server`, open through a tunnel such as `cloudflared tunnel --url http://127.0.0.1:8000`, open on the iPhone): Start; tap "Play call" with sample ids `['fifteen','love']`, then lock the phone and use the Watch Now Playing buttons. Expected: clips audible both unlocked and locked in the default `swap` mode; rapid repeat taps cut the previous call and play the newest; unplugging/blocking a clip file shows an error status.
- [ ] **Step 3: Ask the user which mode spoke locked** in the spike (swap or separate) and, if they say `separate`, set `PLAYBACK_MODE = 'separate'`.
- [ ] **Step 4: Commit** `feat: audio layer with media session and wake lock`.

### Task 6: Storage, UI and wiring

**Files:**
- Create: `app/storage.js`, `tests/storage.test.js`, `app/index.html`, `app/style.css`, `app/main.js`

**Interfaces:**
- Consumes: Tasks 1-5.
- Produces: `export function saveMatch(storage, match): void`, `export function loadMatch(storage): Match | null` (returns `null` on missing, corrupt JSON or a wrong shape; `storage` is any object with `getItem/setItem/removeItem`, so tests pass a fake).

- [ ] **Step 1: Write failing tests** for storage: round trip equals the saved match; corrupt string returns `null`; missing key returns `null`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `storage.js` (JSON under key `tennis-match-v1`). Then `index.html`/`style.css`/`main.js`: a start screen (singles/doubles, ad/no-ad, sets 1/3/5, final set rule, who serves first) and a match screen with large current game score, set scores, server indicator, big Point P1 / Point P2 / Undo buttons, a status line from `onStatus`, and "New match". `main.js`: on start tap → `startAudio({p1,p2,undo})`; each point → `scorePoint` → `saveMatch` → `playClips(callFor(match))` → render; undo → `undoPoint` → `playClips(undoCallFor(match))`; if a saved match exists on load, show "Resume match" which also requires the Start tap to unlock audio. Keyboard arrows and Backspace mapped to p1, p2, undo. Points after `match.winner !== null` do nothing and play nothing.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Manual test on the phone and Watch** (tunnel as in Task 5): play a full game to deuce and advantage, a set, and undo across each boundary; reload mid-game and resume; lock the phone and score from the Watch; connect a Bluetooth speaker. Expected: score and calls match the rules in the spec; reload restores the exact score.
- [ ] **Step 6: Commit** `feat: scoreboard UI, persistence and input wiring`.

### Task 7: Offline install and hosting

**Files:**
- Create: `app/manifest.webmanifest`, `app/sw.js`, `app/icon-192.png`, `app/icon-512.png`
- Modify: `app/index.html` (manifest link, `apple-mobile-web-app-capable`, service worker registration)

- [ ] **Step 1: Implement** the manifest (`display: standalone`, dark theme colors, two icons) and a cache-first service worker that precaches `index.html`, `style.css`, all modules and all clips under a versioned cache name; bump the version string on each release.
- [ ] **Step 2: Publish** `app/` to GitHub Pages (needs the owner's GitHub account; confirm with the user before creating a repo or pushing; if they prefer, use another free static host). Verify the HTTPS URL returns the page and a clip.
- [ ] **Step 3: Manual test:** on the iPhone open the URL, Add to Home Screen, switch on airplane mode, open the installed app, start a match, score from the Watch, hear calls. Expected: everything works offline. Then repeat on the friend's phone from only the link.
- [ ] **Step 4: Commit** `feat: installable offline PWA`.

---

## Self-review notes

- Spec coverage: inputs table (Tasks 5, 6), scoring rules incl. doubles flag and serve order (Tasks 1-2), calls (3), clip generation and voice (4), audio/wake lock/status line (5, 6), persistence (6), offline install and hosting (7), friend-install (7 step 3). Doubles individual server order within a team is not modelled or announced in v1; the spec's calls never name an individual server, so the engine tracks only the serving side. This is a deliberate narrowing of the spec's "track serving order" line.
- Types: `Match`, `gameState`, `callFor`, `undoCallFor`, `playClips`, `startAudio` names are used identically across tasks.
