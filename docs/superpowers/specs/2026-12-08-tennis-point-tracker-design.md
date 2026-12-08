# Tennis Point Tracker: Design

Date: 2026-12-08. Status: draft, awaiting approval.

## Intent
A personal app for friends playing tennis. Someone taps a point (on the Apple Watch or the phone) and the score is called out loud after every point, so nobody argues about 30-15 versus 15-30. It tracks points only. No shot stats.

Used by the owner and one friend. Distribution must be free, with no Apple Developer account, no expiry and no cable.

## Goals
- Score singles and doubles correctly, including deuce, advantage, tiebreaks.
- Score a point from the Apple Watch with the phone locked in a bag or on the bench.
- Call the score aloud through the phone speaker or a Bluetooth speaker the phone is connected to.
- Undo the last point.
- Install by opening a link and tapping Add to Home Screen. Works offline after first load.

## Non-goals
- No native iOS or watchOS app. No App Store.
- No stats (aces, winners, errors), no accounts, no server, no leagues, no match history sync.
- No Android support promised (not tested).
- Voice from the Watch's own speaker is not possible with this design. Audio always comes from the phone.

## Anti-goals
- Never silently miss a spoken call. If speech fails, the screen must still show the score and the failure must be visible.
- No scoring state that can desync between Watch and phone: the phone page is the single source of truth.

## Approaches considered
1. Native Watch app, Watch speaks. Best Watch UX. Rejected: needs a paid developer account or 7-day signing for the friend.
2. Watch Shortcut that scores and speaks. Free and shareable, but scoring state and rules are clumsy in Shortcuts, and unverified.
3. **Chosen:** Web app on the phone, controlled from the Watch's Now Playing screen. Verified in a spike (2026-12-08): Watch Previous/Next/Play-Pause buttons score points on the phone page, with the screen locked.

## What the spike proved and found
- Watch Now Playing buttons reach the page, including with the screen locked.
- Live browser text-to-speech (speechSynthesis) works with the screen on but is **silent when the screen is locked**.
- Pre-recorded audio clips played through the page's audio element **do play with the screen locked**.
- Therefore all calls are pre-recorded clips, not live speech.
- Open item: the spike had two clip-playback modes, "swap" (reuse the silent-loop audio element) and "separate" (second audio element). Both are built in the spike; the user reported clips speak locked but not which mode. The app will use the one the user confirms.

## Design

### Inputs
| Input | Action |
|---|---|
| Watch Now Playing: Previous | Point for Player 1 |
| Watch Now Playing: Next | Point for Player 2 |
| Watch Now Playing: Play/Pause | Undo last point |
| AirPods / Bluetooth media remote | Same media actions (works if the device sends next/previous/play-pause) |
| On-screen big buttons | Point P1, Point P2, Undo |
| Keyboard arrows / Backspace | P1, P2, Undo (while the page is on screen) |

The page keeps a silent audio loop playing so iOS treats it as a media player, requests a screen wake lock, and re-requests it when the page becomes visible again. Pause/play events must restart the silent loop so the page stays registered.

### Scoring engine (pure logic, unit-testable)
Settings chosen at match start:
- Singles or doubles.
- Ad or no-ad (deciding point at deuce).
- Best of 1, 3 or 5 sets.
- Games per set (default 6), tiebreak at 6-6 (to 7, win by 2), final set: tiebreak, super tiebreak to 10, or play on.
- First server chosen at start. Serve alternates each game; in a tiebreak, after the first point then every two points. Doubles: also track serving order within each team (needed only to name who serves, see Calls).

The engine is a function from (state, event) to state, with a history stack for undo. State is saved to localStorage after every point so a page reload or crash resumes the match.

### Calls
Announced after every point, server's score first, standard umpire style:
- Game points: "Fifteen love", "Thirty fifteen", "Forty thirty", "Deuce", "Advantage Player one".
- Game won: "Game Player one. Games, 3 2." (the games number is two clips: one number each).
- Set won: "Set Player one. Sets, 1 0."
- Match won: "Game, set, match, Player one."
- Tiebreak: points as numbers, "Five three".
- Changing ends: "Change ends" after odd games.
- Undo: says "Undo" then the restored score.

Players are called "Player one" and "Player two" in v1 (my call: custom names would need more recorded audio).

### Audio
- Calls are short pre-recorded clips (m4a/AAC), a few dozen: score words, numbers 0 to 10, game/set/match, change ends, undo, deuce, advantage, player one, player two.
- Played by sequencing clips with the chosen playback mode from the spike; the whole call must start within about 1 second of the tap.
- Clips are generated offline on macOS with the `say` command (voice Samantha, en_US) and converted with `afconvert`, then committed with the app. Voice is my call; replaceable by swapping files.
- Output goes wherever the phone's audio is routed (speaker or Bluetooth).

### Screen
Large score for the current game, set scores, who serves, big tap buttons, undo. Dark background. Settings and start-match screen. A small status line shows audio state, wake lock state and any playback error.

### Hosting and install
- Static files only (HTML, JS, clips, manifest, service worker for offline).
- Hosted on a free static host over HTTPS (needed for wake lock and install). My call: GitHub Pages. Needs the owner's account and a public repo or a free-tier alternative; to be confirmed when we get to it.
- Friend installs by opening the link in Safari and tapping Share, then Add to Home Screen.

## Constraints and risks
- iOS may change how background web audio behaves. Mitigation: visible status line, on-screen buttons always work.
- Phone must be running the page (wake lock or locked with audio active), and the first Start tap is required each session to unlock audio.
- Watch Now Playing screen is taken over by this page during a match.
- Pre-recorded calls limit the app to the phrases that were recorded.

## Left to the builder
- Exact clip list and file naming; tiebreak and change-ends edge cases.
- UI visual design within the sketch above.
- Test plan: unit tests for the scoring engine (deuce, ad, no-ad, tiebreaks, doubles serve order, undo across game and set boundaries). Manual test with Watch, locked phone, Bluetooth speaker.
