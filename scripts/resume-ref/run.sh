#!/bin/sh
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
# launchd's PATH omits Homebrew; resolve once to an absolute executable.
PATH="${PATH:-/usr/bin:/bin}:/opt/homebrew/bin:/usr/local/bin"
export PATH
RESUME_REF_OPS=$(command -v ops || true)
export RESUME_REF_OPS
exec /usr/bin/python3 "$HERE/resume_ref.py" "$@"
