#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
source "$ROOT/scripts/e2e-specs.sh"

failures=0

check() {
  local name="$1" want="$2" got="$3"
  if [[ "$got" == "$want" ]]; then
    echo "ok   $name"
  else
    echo "FAIL $name: expected '$want', got '$got'" >&2
    failures=$((failures + 1))
  fi
}

peer() {
  local spec="$1"
  if e2e_needs_collab_peer "$spec"; then echo yes; else echo no; fi
}

check "a peer spec needs the collaboration peer" yes "$(peer e2e/tests/109-live-collaboration-peer.spec.ts)"
check "a peer spec with a line filter needs it too" yes "$(peer e2e/tests/109-live-collaboration-peer.spec.ts:42)"
check "an ordinary spec does not" no "$(peer e2e/tests/21-library.spec.ts)"
check "a browser-harness spec does not" no "$(peer e2e/tests/24-pdf-selection-browser.spec.ts)"
check "a spec merely named peer does not" no "$(peer e2e/tests/peer.spec.ts)"
check "a peer helper file is not a spec" no "$(peer e2e/tests/109-live-collaboration-peer.ts)"

notes() {
  local spec="$1"
  if e2e_needs_notes "$spec"; then echo yes; else echo no; fi
}

check "a packaged notes spec needs Notes" yes "$(notes e2e/tests/123-notes-artifact-runtime.spec.ts)"
check "a notes spec with a line filter needs it too" yes "$(notes e2e/tests/123-notes-artifact-runtime.spec.ts:42)"
check "an ordinary spec does not need Notes" no "$(notes e2e/tests/21-library.spec.ts)"
check "a peer spec does not need Notes" no "$(notes e2e/tests/109-live-collaboration-peer.spec.ts)"
check "a notes helper file is not a spec" no "$(notes e2e/tests/123-notes-artifact-runtime.ts)"
check "the Notes flag spec starts with Notes off" no "$(notes e2e/tests/126-notes-flag.spec.ts)"
check "the Notes flag spec with a line filter starts with Notes off too" no "$(notes e2e/tests/126-notes-flag.spec.ts:12)"

check "ordinary specs turn live collaboration and Notes off and reset the app zoom and the PDF sync default so none leaks between specs" \
  '{"oleafly.dictionary.locale":"en_US","oleafly.spellcheck":"1","oleafly.harper":"1","oleafly.liveCollaboration":"0","oleafly.notes":"0","oleafly.appZoom":null,"oleafly.pdfSyncByDefault":null,"oleafly.preview.detached.*":null}' \
  "$(e2e_launch_seed_for e2e/tests/21-library.spec.ts)"
check "a run without a spec keeps live collaboration and Notes off" \
  '{"oleafly.dictionary.locale":"en_US","oleafly.spellcheck":"1","oleafly.harper":"1","oleafly.liveCollaboration":"0","oleafly.notes":"0","oleafly.appZoom":null,"oleafly.pdfSyncByDefault":null,"oleafly.preview.detached.*":null}' \
  "$(e2e_launch_seed_for "")"

launch_values() {
  SEED="$(e2e_launch_seed_for "$1")" node -e '
    const seed = JSON.parse(process.env.SEED);
    process.stdout.write([seed["oleafly.liveCollaboration"], seed["oleafly.notes"], seed["oleafly.dictionary.locale"], seed["oleafly.harper"], String(seed["oleafly.appZoom"]), String(seed["oleafly.preview.detached.*"])].join(","));
  ' 2>&1 || true
}

check "a peer spec turns live collaboration on at launch and keeps the rest" "1,0,en_US,1,null,null" \
  "$(launch_values e2e/tests/109-live-collaboration-peer.spec.ts)"
check "a notes spec turns Notes on at launch and keeps the rest" "0,1,en_US,1,null,null" \
  "$(launch_values e2e/tests/123-notes-artifact-runtime.spec.ts)"

if ((failures > 0)); then
  echo "$failures e2e spec selection check(s) failed" >&2
  exit 1
fi
echo "all e2e spec selection checks passed"
