#!/bin/sh
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec /usr/bin/python3 -m pip install --upgrade --target "$HERE/vendor" -r "$HERE/requirements.txt"
