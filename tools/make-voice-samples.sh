#!/usr/bin/env bash
# Audition clips: one sample call per macOS voice, written to app/voice-test/.
set -euo pipefail
cd "$(dirname "$0")/.."
TEXT='Fifteen love. Thirty love. Forty love. Deuce. Advantage Wilson. Yonex wins, score is 3 2. Artengo wins, Decathlon. Game, set, match, Wilson. Six four, three six, six two.'
VOICES=("Samantha" "Daniel" "Karen" "Moira" "Tessa" "Reed (English (US))" "Eddy (English (US))" "Shelley (English (UK))" "Flo (English (US))" "Sandy (English (UK))" "Rishi" "Ralph")
tmp=$(mktemp -d)
: > app/voice-test/list.txt
for v in "${VOICES[@]}"; do
  id=$(echo "$v" | tr 'A-Z' 'a-z' | sed 's/[^a-z0-9]\{1,\}/-/g; s/-$//')
  if say -v "$v" -o "$tmp/$id.aiff" "$TEXT" 2>/dev/null; then
    afconvert -f m4af -d aac "$tmp/$id.aiff" "app/voice-test/$id.m4a"
    echo "$id|$v" >> app/voice-test/list.txt
  else
    echo "skip $v"
  fi
done
rm -rf "$tmp"
cat app/voice-test/list.txt
