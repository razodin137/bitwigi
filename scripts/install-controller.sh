#!/usr/bin/env bash
# Install the Project Builder controller script into Bitwig's user folder.
#
#   ./scripts/install-controller.sh
#   BITWIG_CONTROLLER_DIR=~/somewhere ./scripts/install-controller.sh

set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
TARGET=${BITWIG_CONTROLLER_DIR:-$HOME/Bitwig Studio/Controller Scripts/razodin}

install -d "$TARGET"
install -m 644 "$ROOT/controller/razodin/ProjectBuilder.control.js" "$TARGET/"
printf 'installed %s\n' "$TARGET/ProjectBuilder.control.js"
printf 'add it once under Settings -> Controllers -> razodin -> Project Builder\n'
