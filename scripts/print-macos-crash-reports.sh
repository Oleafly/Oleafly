#!/usr/bin/env bash
set -uo pipefail

MINUTES="${OLEAFLY_CRASH_REPORT_MINUTES:-180}"
DIRS="${OLEAFLY_CRASH_REPORT_DIRS:-$HOME/Library/Logs/DiagnosticReports:/Library/Logs/DiagnosticReports}"

summarize() {
  python3 - "$1" 2>/dev/null <<'SUMMARY'
import json
import sys

path = sys.argv[1]
text = open(path, encoding="utf-8", errors="replace").read()
head, _, body = text.partition("\n")
meta = json.loads(head)
report = json.loads(body)
images = report.get("usedImages", [])
faulting = report.get("faultingThread")
print(f"process: {report.get('procName') or meta.get('name')}")
print(f"exception: {json.dumps(report.get('exception'))}")
print(f"termination: {json.dumps(report.get('termination'))}")
for index, thread in enumerate(report.get("threads", [])):
    crashed = index == faulting
    print(f"thread {index} {thread.get('name', '')}{'  <- crashed' if crashed else ''}")
    for frame in thread.get("frames", [])[: 60 if crashed else 12]:
        image_index = frame.get("imageIndex", -1)
        image = images[image_index].get("name", "?") if 0 <= image_index < len(images) else "?"
        symbol = frame.get("symbol") or hex(frame.get("imageOffset", 0))
        print(f"    {image}  {symbol} + {frame.get('symbolLocation', 0)}")
SUMMARY
}

found=0
IFS=':' read -r -a dirs <<<"$DIRS"
for dir in "${dirs[@]}"; do
  [[ -d "$dir" ]] || continue
  while IFS= read -r -d '' report; do
    found=1
    echo "::group::Crash report $report"
    if ! summarize "$report"; then
      head -c 20000 "$report"
      echo
    fi
    echo "::endgroup::"
  done < <(find "$dir" -maxdepth 1 -type f \( -name '*.ips' -o -name '*.crash' \) -mmin "-$MINUTES" -print0 2>/dev/null)
done

if [[ "$found" -eq 0 ]]; then
  echo "No crash reports from the last $MINUTES minutes."
fi
exit 0
