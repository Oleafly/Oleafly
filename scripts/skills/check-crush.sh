#!/usr/bin/env bash
set -euo pipefail

version="${1:?usage: check-crush.sh <crush tag> [skills folder]}"
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
skills_root="${2:-$repo_root/src-tauri/resources/skills}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$version" \
  https://github.com/charmbracelet/crush.git "$work/crush"

mkdir "$work/shared"
count=0
for skill in "$skills_root"/*/; do
  skill="${skill%/}"
  [[ -f "$skill/SKILL.md" ]] || continue
  ln -s "$skill" "$work/shared/$(basename "$skill")"
  count=$((count + 1))
done
if [[ "$count" -eq 0 ]]; then
  echo "No skills found under $skills_root" >&2
  exit 1
fi
echo "Linked $count skills into $work/shared, as Oleafly links them into ~/.config/crush/skills"

cp "$repo_root/scripts/skills/crush/oleafly_skills_test.go" "$work/crush/internal/skills/"
cd "$work/crush"
OLEAFLY_SKILLS="$work/shared" go test ./internal/skills -run '^TestOleaflySkillsLoadInCrush$' -count=1 -v
