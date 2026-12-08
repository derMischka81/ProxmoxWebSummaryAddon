#!/bin/bash
# Entfernt die Erweiterung "CPU- und RAM-Verbrauch nach Gast" aus der Proxmox-Weboberfläche.
# Der Ordner dieses Skripts (z. B. der Git-Klon) bleibt erhalten und kann danach gelöscht werden.
set -euo pipefail

NAME=cpu-by-guest
SRC_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
TPL=${PVE_TPL:-/usr/share/pve-manager/index.html.tpl}
HOOK=${PVE_HOOK:-/etc/apt/apt.conf.d/99pve-cpu-by-guest}
LEGACY_DIR=${PVE_LEGACY_DIR:-/root/pve-cpu-by-guest}       # Kopie früherer Versionen

[ "$(id -u)" = 0 ] || { echo "Bitte als root ausführen." >&2; exit 1; }

rm -f "$HOOK"
[ -f "$TPL" ] && sed -i "\#/pve2/js/$NAME.js#d" "$TPL"
rm -f "${PVE_JS_DIR:-/usr/share/pve-manager/js}/$NAME.js"
if command -v systemctl >/dev/null && [ -z "${PVE_NO_RESTART:-}" ]; then
    systemctl reload-or-restart pveproxy
fi

# Kopie früherer Versionen aufräumen (nur, wenn es nicht dieser Ordner ist)
if [ -d "$LEGACY_DIR" ] && [ "$LEGACY_DIR" != "$SRC_DIR" ] && [ -f "$LEGACY_DIR/$NAME.js" ]; then
    rm -rf "$LEGACY_DIR"
fi

echo "Entfernt. Weboberfläche neu laden (Strg+F5)."
echo "Der Ordner $SRC_DIR kann jetzt gelöscht werden."
