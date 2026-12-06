#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if [[ "$#" -ne 1 ]]; then
  echo "usage: $0 <version>   (e.g. 0.2.0)" >&2
  exit 1
fi

VERSION="${1#v}"

if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-+.][0-9A-Za-z.-]+)?$ ]]; then
  echo "error: '$VERSION' is not a valid semver version (e.g. 0.2.0)" >&2
  exit 1
fi

pkg="$ROOT/package.json"
conf="$ROOT/src-tauri/tauri.conf.json"
cargo="$ROOT/src-tauri/Cargo.toml"
lock="$ROOT/Cargo.lock"
metainfo="$ROOT/src-tauri/linux/com.oleafly.app.metainfo.xml"

for f in "$pkg" "$conf" "$cargo" "$lock" "$metainfo"; do
  [[ -f "$f" ]] || { echo "error: missing $f" >&2; exit 1; }
done

# package.json / tauri.conf.json: the first top-level "version" field. Slurp
# mode + a non-global substitution replaces only that first occurrence.
perl -0pi -e 's/("version"\s*:\s*")[^"]*(")/${1}'"$VERSION"'${2}/' "$pkg"
perl -0pi -e 's/("version"\s*:\s*")[^"]*(")/${1}'"$VERSION"'${2}/' "$conf"

# Cargo.toml: only the line-anchored [package] `version = "..."`. Dependency
# versions like `serde = { version = "1" }` are indented/inline, so they never
# match `^version = `.
perl -pi -e 'if (!$seen && /^version = "/) { s/^version = "[^"]*"/version = "'"$VERSION"'"/; $seen = 1 }' "$cargo"

perl -0pi -e 's/(name = "oleafly"\nversion = ")[^"]*(")/${1}'"$VERSION"'${2}/' "$lock"

if ! grep -q "<release version=\"$VERSION\"" "$metainfo"; then
  TODAY="$(date -u +%Y-%m-%d)"
  RELEASE_URL="https://github.com/Oleafly/Oleafly/releases/tag/v$VERSION"
  RELEASE_TYPE=""
  [[ "$VERSION" == *-* ]] && RELEASE_TYPE=' type="development"'
  VERSION="$VERSION" TODAY="$TODAY" RELEASE_URL="$RELEASE_URL" RELEASE_TYPE="$RELEASE_TYPE" perl -0pi -e \
    's|(  <releases>\n)|$1    <release version="$ENV{VERSION}" date="$ENV{TODAY}"$ENV{RELEASE_TYPE}>\n      <url type="details">$ENV{RELEASE_URL}</url>\n    </release>\n|' \
    "$metainfo"
fi

# AppStream sorts 1.2.3-rc above 1.2.3, so a final release replaces its
# release candidates or validation (and Flathub's linter) fails.
if [[ "$VERSION" != *-* ]]; then
  VERSION="$VERSION" perl -0pi -e \
    's|    <release version="\Q$ENV{VERSION}\E-[^"]*"[^>]*>\n(?:      [^\n]*\n)*?    </release>\n||g' \
    "$metainfo"
fi

echo "Set version to $VERSION in:"
echo "  - package.json"
echo "  - src-tauri/tauri.conf.json"
echo "  - src-tauri/Cargo.toml"
echo "  - Cargo.lock"
echo "  - src-tauri/linux/com.oleafly.app.metainfo.xml"
echo
echo "Next steps:"
echo "  git commit -am \"chore: release v$VERSION\""
echo "  git tag v$VERSION && git push origin v$VERSION   # triggers the Release workflow"
