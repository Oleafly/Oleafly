#!/usr/bin/env bash
set -u

out="${1:?usage: e2e-freeze-diagnostics.sh <output-dir>}"
mkdir -p "$out" || exit 0

as_root=()
if [[ "$(id -u)" != 0 ]] && sudo -n true 2>/dev/null; then
  as_root=(sudo -n)
fi

if [[ "$(uname -s)" == Darwin ]]; then
  processes() {
    date -u
    ps -axo pid,ppid,stat,pcpu,etime,comm | grep -iE "oleafly|webkit|  PID"
  }
  processes > "$out/processes.log" 2>&1
  samplers=()
  for pid in $(pgrep -x Oleafly) $(pgrep -f com.apple.WebKit.WebContent) $(pgrep -f com.apple.WebKit.Networking); do
    ${as_root[@]+"${as_root[@]}"} sample "$pid" 3 -file "$out/sample-$pid.log" > /dev/null 2>&1 &
    samplers+=("$!")
  done
  [[ "${#samplers[@]}" -eq 0 ]] || wait "${samplers[@]}"
  processes > "$out/processes-later.log" 2>&1
  ${as_root[@]+"${as_root[@]}"} chmod -R a+r "$out" 2>/dev/null
  exit 0
fi

threads() {
  date -u
  ps -eLo pid,tid,ppid,stat,pcpu,wchan:32,comm | grep -iE "oleafly|webkit|  PID"
}
threads > "$out/threads.log" 2>&1

command -v gdb >/dev/null 2>&1 || exit 0

for pid in $(pgrep -x oleafly-desktop) $(pgrep -f WebKitWebProcess) $(pgrep -f WebKitNetworkProcess); do
  timeout 45 ${as_root[@]+"${as_root[@]}"} gdb -p "$pid" -batch -nx \
    -ex "set pagination off" -ex "set debuginfod enabled off" \
    -ex "info threads" -ex "thread apply all bt 40" > "$out/backtrace-$pid.log" 2>&1
done

sleep 5
threads > "$out/threads-5s-later.log" 2>&1
exit 0
