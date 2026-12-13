#!/usr/bin/env bash
# Writes the portal URL (your GitHub Pages address) into package.json and
# dist/userScript.js. You can run it again to change the URL.
#
#   scripts/configure.sh <github-user> [repo-name]
#
set -euo pipefail

user="${1:?Usage: scripts/configure.sh <github-user> [repo-name]}"
repo="${2:-tv-app}"
url="https://${user}.github.io/${repo}/"

cd "$(dirname "$0")/.."
perl -pi -e "s#__PORTAL_URL__|https://[A-Za-z0-9-]+\.github\.io/[^\"']*#${url}#g" package.json dist/userScript.js

echo "Portal URL: ${url}"
grep -n "websiteURL" package.json
grep -n "var PORTAL_URL" dist/userScript.js
