#!/bin/sh
# Publish the current app/ to a separate preview site, leaving the live site untouched.
# Usage: tools/deploy-preview.sh OWNER/REPO   (GitHub Pages must serve that repo's gh-pages branch)
set -e
REPO="$1"; [ -n "$REPO" ] || { echo "usage: $0 OWNER/REPO"; exit 1; }
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d)
cp -R "$ROOT/app/." "$TMP/"
# own cache name and a visible label, so it never collides with the live app on the same github.io origin
sed -i '' "s/tennis-v/preview-v/g" "$TMP/sw.js"
sed -i '' "s/VERSION = 'v/VERSION = 'preview v/" "$TMP/version.js"
cd "$TMP" && git init -q -b gh-pages && git add -A && git commit -q -m "preview build" && git push -q -f "https://github.com/$REPO.git" gh-pages
echo "pushed preview to $REPO"
