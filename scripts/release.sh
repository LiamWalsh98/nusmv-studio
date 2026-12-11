#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
test -z "$(git status --porcelain)"
test "$(gh repo view --json visibility --jq .visibility)" = PRIVATE
sha=$(git rev-parse HEAD)
version=$(node -p 'require("./package.json").version')
draft="desktop-test-${sha:0:12}"
npm ci
STUDIO_ICON_SET=jiggicons npm run build
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
COPYFILE_DISABLE=1 tar -czf "$stage/studio-renderer.tar.gz" -C dist ui
(cd "$stage" && shasum -a 256 studio-renderer.tar.gz > studio-renderer.sha256)
gh release create "$draft" "$stage"/studio-renderer.* --draft --target "$sha" --title "Temporary renderer for $version" --notes "Compiled assets for native release tests."
git push origin "$sha:refs/tags/v$version"
