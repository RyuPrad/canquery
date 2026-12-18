#!/usr/bin/env bash
# Build only on the target platform. A release packages these tested bytes.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
crate="$root/server/native/charts"
helper="$root/server/native/bin/canquery-charts"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$crate/target}"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"

cargo build --release --locked --manifest-path "$crate/Cargo.toml" --bin canquery-charts
if [[ -L "${helper%/*}" || -L "$helper" ]]; then
    echo 'Refusing to install the chart helper through a symlink' >&2
    exit 1
fi
install -Dm755 "$CARGO_TARGET_DIR/release/canquery-charts" "$helper"
version="$("$helper" --version)"
if [[ "$version" != 'canquery-charts 1' ]]; then
    echo 'Unexpected chart helper protocol version' >&2
    exit 1
fi
digest="$(sha256sum "$helper")"
printf '%s\n' "${digest%% *}"
