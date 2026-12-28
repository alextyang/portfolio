#!/bin/sh
set +x
set -eu
# Python parses settings as data, never sources them or places secrets in argv.
CDPATH='' cd -P "$(dirname "$0")"
exec python3 digest.py "$@"
