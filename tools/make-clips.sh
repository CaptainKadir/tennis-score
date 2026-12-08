#!/usr/bin/env bash
# Generates app/clips/<id>.m4a from CLIP_TEXT using macOS say + afconvert.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
node --input-type=module -e "import {CLIP_TEXT} from './app/calls.js'; for (const [k,v] of Object.entries(CLIP_TEXT)) console.log(k+'|'+v)" |
while IFS='|' read -r id text; do
  say -v Samantha -o "$tmp/$id.aiff" "$text"
  afconvert -f m4af -d aac "$tmp/$id.aiff" "app/clips/$id.m4a"
done
rm -rf "$tmp"
echo "clips: $(ls app/clips | wc -l | tr -d ' ')"
