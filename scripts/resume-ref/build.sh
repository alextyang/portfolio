#!/bin/sh
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
STAGING=$(mktemp -d "$HERE/.vendor-build.XXXXXX")
cleanup() {
    if [ ! -d "$HERE/vendor" ] && [ -d "$STAGING/previous" ]; then
        mv "$STAGING/previous" "$HERE/vendor"
    fi
    rm -rf "$STAGING"
}
trap cleanup 0
trap 'exit 1' 1 2 15
"${RESUME_REF_BUILD_PYTHON:-/usr/bin/python3}" -m pip install --target "$STAGING/vendor" -r "$HERE/requirements.txt"
if [ -d "$HERE/vendor" ]; then
    mv "$HERE/vendor" "$STAGING/previous"
fi
mv "$STAGING/vendor" "$HERE/vendor"
