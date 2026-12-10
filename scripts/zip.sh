#!/usr/bin/env bash

# Git for Windows 2.56.1.windows.2 stopped shipping unzip. Windows' own tar reads zips.
if command -v unzip >/dev/null 2>&1; then
  zip_names() { unzip -Z1 "$1"; }
  zip_extract() { unzip -oq "$1" ${3:+"$3"} -d "$2"; }
else
  zip_names() { "${SYSTEMROOT:?unzip is not installed}/System32/tar.exe" -tf "$1" | tr -d '\r'; }
  zip_extract() { "${SYSTEMROOT:?unzip is not installed}/System32/tar.exe" -xf "$1" -C "$2" ${3:+"$3"}; }
fi
