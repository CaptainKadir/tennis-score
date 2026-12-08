# Polish and features: design (addendum to the point tracker design)

Date: 2026-12-08. Scope agreed in chat: "proceed" with the proposal, no stats tagging, names chosen from pre-recorded clips.

## Features
1. **Player names from pre-recorded clips.** Each side picks one of: Player 1, Player 2, Wilson, Yonex, Artengo, Decathlon. Both sides must differ. Names show on the scoreboard and are spoken in calls (advantage, game wins, set wins, match end). Default: Player 1 / Player 2. Saved matches without names fall back to the defaults.
2. **Match clock.** Elapsed time shown during the match, kept in the saved match.
3. **Match history.** Finished matches (date, names, set scores, duration, format) saved locally, newest first, capped at 50, with delete.
4. **Share result.** Share sheet text summary (Web Share API, clipboard fallback).
5. **Settings.** Voice on/off, theme auto/light/dark. Stored locally.
6. **Visual polish.** Broadcast-style scoreboard card, serving ball marker, tiebreak badge, score pop animation, light and dark themes, bottom navigation (Play, History, Settings), safe-area spacing, large tap targets.

## Non-goals
- No stats tagging (aces, errors). No accounts or sync. No haptics (iOS Safari does not support vibration). No volume slider (iOS ignores page volume; use phone/speaker volume).

## Calls
Unchanged apart from names replacing "Player one/two".

## Risks
- Brand names may be pronounced oddly by the macOS voice; spelled phonetically in clip text and replaceable.
