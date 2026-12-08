#!/bin/bash
# Installiert die Erweiterung "CPU- und RAM-Verbrauch nach Gast" in die Proxmox-Weboberfläche.
# Auf dem Proxmox-Host als root ausführen. Mehrfaches Ausführen ist unbedenklich.
# Die Dateien werden direkt aus dem Ordner dieses Skripts verwendet (z. B. dem Git-Klon).
#   ./install.sh          installieren / aktualisieren + APT-Hook einrichten
#   ./install.sh --hook   (vom APT-Hook aufgerufen) nur neu einspielen, still
set -euo pipefail

NAME=cpu-by-guest
SRC_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
JS_SRC="$SRC_DIR/$NAME.js"
JS_DST=${PVE_JS_DIR:-/usr/share/pve-manager/js}/$NAME.js
TPL=${PVE_TPL:-/usr/share/pve-manager/index.html.tpl}
HOOK=${PVE_HOOK:-/etc/apt/apt.conf.d/99pve-cpu-by-guest}
LEGACY_DIR=${PVE_LEGACY_DIR:-/root/pve-cpu-by-guest}       # Kopie früherer Versionen dieses Skripts
HOOK_MODE=0
[ "${1:-}" = "--hook" ] && HOOK_MODE=1

say() { [ "$HOOK_MODE" = 1 ] || echo "$@"; }

[ "$(id -u)" = 0 ] || { echo "Bitte als root ausführen." >&2; exit 1; }
[ -f "$TPL" ] || { echo "$TPL nicht gefunden – ist das ein Proxmox-VE-Host?" >&2; exit 1; }
[ -f "$JS_SRC" ] || { echo "$JS_SRC nicht gefunden." >&2; exit 1; }

# 1) JS-Datei bereitstellen (wird unter /pve2/js/ ausgeliefert)
install -m 0644 "$JS_SRC" "$JS_DST"
VER=$(md5sum "$JS_DST" | cut -c1-8)          # Cache-Busting für den Browser

# 2) Script-Tag hinter pvemanagerlib.js in die HTML-Vorlage einfügen bzw. aktualisieren
TAG="<script type=\"text/javascript\" src=\"/pve2/js/$NAME.js?v=$VER\"></script>"
CHANGED=0
if grep -q "/pve2/js/$NAME.js" "$TPL"; then
    if ! grep -qF "$TAG" "$TPL"; then
        sed -i "\#/pve2/js/$NAME.js#c\\    $TAG" "$TPL"
        CHANGED=1
    fi
else
    if ! grep -q 'pvemanagerlib\.js' "$TPL"; then
        echo "[$NAME] pvemanagerlib.js nicht in $TPL gefunden – Vorlage hat sich geändert, nichts eingefügt." >&2
        exit 1
    fi
    sed -i "/pvemanagerlib\.js/a\\    $TAG" "$TPL"
    CHANGED=1
fi

# 3) APT-Hook: nach jedem dpkg-Lauf erneut einspielen (pve-manager-Updates überschreiben die Vorlage).
#    Zeigt auf dieses Skript an seinem aktuellen Ort; wird neu geschrieben, wenn sich der Ort ändert.
HOOK_CONTENT="// Spielt die Proxmox-UI-Erweiterung $NAME nach Paket-Updates neu ein
DPkg::Post-Invoke { \"if [ -x '$SRC_DIR/install.sh' ]; then '$SRC_DIR/install.sh' --hook || true; fi\"; };"
if [ ! -f "$HOOK" ] || [ "$(cat "$HOOK")" != "$HOOK_CONTENT" ]; then
    printf '%s\n' "$HOOK_CONTENT" > "$HOOK"
    say "APT-Hook eingerichtet: $HOOK → $SRC_DIR/install.sh"
fi

# Hinweis auf die Kopie früherer Versionen, die nicht mehr gebraucht wird
if [ "$HOOK_MODE" = 0 ] && [ -d "$LEGACY_DIR" ] && [ "$LEGACY_DIR" != "$SRC_DIR" ]; then
    echo "Hinweis: $LEGACY_DIR stammt von einer früheren Version und wird nicht mehr gebraucht."
    echo "         Entfernen mit: rm -rf $LEGACY_DIR"
fi

# 4) pveproxy neu laden, damit die geänderte Vorlage gilt
if [ "$CHANGED" = 1 ]; then
    if command -v systemctl >/dev/null && [ -z "${PVE_NO_RESTART:-}" ]; then
        systemctl reload-or-restart pveproxy
    fi
    say "Vorlage aktualisiert, pveproxy neu geladen."
    [ "$HOOK_MODE" = 1 ] && echo "[$NAME] nach Update neu eingespielt."
fi

say "Fertig. Weboberfläche neu laden (Strg+F5) → Node → Übersicht."
say "Den Ordner $SRC_DIR nicht löschen oder verschieben – der APT-Hook nutzt ihn."
