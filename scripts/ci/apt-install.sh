#!/usr/bin/env bash
# GitHub's Ubuntu images also list packages.microsoft.com, and apt-get update
# fails as a whole when that server does (403 on 2026-12-11).
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo "usage: $0 <package> [<package>...]" >&2
  exit 2
fi

sudo rm -f /etc/apt/sources.list.d/*microsoft*
sudo apt-get -o Acquire::Retries=3 update
sudo apt-get -o Acquire::Retries=3 install -y "$@"
