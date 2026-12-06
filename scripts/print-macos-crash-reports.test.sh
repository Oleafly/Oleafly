#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEST_ROOT="$(mktemp -d /tmp/oleafly-crash-report-test.XXXXXX)"

cleanup_test() {
  rm -rf "$TEST_ROOT"
}
trap cleanup_test EXIT

REPORTS="$TEST_ROOT/reports"
mkdir -p "$REPORTS"

cat >"$REPORTS/oleafly_research-recent.ips" <<'REPORT'
{"app_name":"oleafly_research-0123","name":"oleafly_research-0123","bug_type":"309"}
{"procName":"oleafly_research-0123","exception":{"type":"EXC_BAD_ACCESS","signal":"SIGBUS","subtype":"KERN_PROTECTION_FAILURE at 0x0000000104000000"},"termination":{"namespace":"SIGNAL","code":10},"faultingThread":1,"usedImages":[{"name":"oleafly_research-0123"},{"name":"libsqlite3"}],"threads":[{"name":"main","frames":[{"imageIndex":0,"imageOffset":4096,"symbol":"main","symbolLocation":12}]},{"name":"tokio-runtime-worker","frames":[{"imageIndex":1,"imageOffset":8192,"symbol":"walIndexAppend","symbolLocation":40},{"imageIndex":0,"imageOffset":12288}]}]}
REPORT

printf 'not json at all\n' >"$REPORTS/broken-recent.ips"

cat >"$REPORTS/old.ips" <<'REPORT'
{"name":"old_process"}
{"procName":"old_process","threads":[]}
REPORT
touch -t 202001010000 "$REPORTS/old.ips"

run_printer() {
  OLEAFLY_CRASH_REPORT_DIRS="$1" OLEAFLY_CRASH_REPORT_MINUTES=60 \
    bash "$ROOT/scripts/print-macos-crash-reports.sh"
}

output="$(run_printer "$REPORTS:$TEST_ROOT/missing")"
grep -Fq 'exception: {"type": "EXC_BAD_ACCESS", "signal": "SIGBUS"' <<<"$output"
grep -Fq 'thread 1 tokio-runtime-worker  <- crashed' <<<"$output"
grep -Fq 'libsqlite3  walIndexAppend + 40' <<<"$output"
grep -Fq 'oleafly_research-0123  0x3000 + 0' <<<"$output"
grep -Fq 'not json at all' <<<"$output"
if grep -Fq 'old_process' <<<"$output"; then
  exit 1
fi

empty="$TEST_ROOT/empty"
mkdir -p "$empty"
grep -Fq 'No crash reports from the last 60 minutes.' <<<"$(run_printer "$empty:$TEST_ROOT/missing")"

echo 'macOS crash report printer tests passed'
