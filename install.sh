#!/bin/bash
# Installiert die Erweiterung "CPU-Anteil nach VM/Container" in die Proxmox-Weboberfläche.
# Auf dem Proxmox-Host als root ausführen. Mehrfaches Ausführen ist unbedenklich.
#   ./install.sh          installieren + APT-Hook einrichten
#   ./install.sh --hook   (vom APT-Hook aufgerufen) nur neu einspielen, still
set -euo pipefail

NAME=cpu-by-guest
SRC_DIR=/root/pve-cpu-by-guest                 # dauerhafte Kopie (überlebt Updates)
JS_DST=/usr/share/pve-manager/js/$NAME.js
TPL=/usr/share/pve-manager/index.html.tpl
HOOK=/etc/apt/apt.conf.d/99pve-cpu-by-guest
HOOK_MODE=0
[ "${1:-}" = "--hook" ] && HOOK_MODE=1

say() { [ "$HOOK_MODE" = 1 ] || echo "$@"; }

[ "$(id -u)" = 0 ] || { echo "Bitte als root ausführen." >&2; exit 1; }
[ -f "$TPL" ] || { echo "$TPL nicht gefunden – ist das ein Proxmox-VE-Host?" >&2; exit 1; }

# Beim ersten Aufruf Dateien nach $SRC_DIR kopieren (Quelle = Ordner dieses Skripts)
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ "$HERE" != "$SRC_DIR" ]; then
    mkdir -p "$SRC_DIR"
    cp "$HERE/$NAME.js" "$HERE/install.sh" "$HERE/uninstall.sh" "$SRC_DIR/"
    chmod +x "$SRC_DIR/install.sh" "$SRC_DIR/uninstall.sh"
fi

# 1) JS-Datei bereitstellen (wird unter /pve2/js/ ausgeliefert)
install -m 0644 "$SRC_DIR/$NAME.js" "$JS_DST"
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

# 3) APT-Hook: nach jedem dpkg-Lauf erneut einspielen (pve-manager-Updates überschreiben die Vorlage)
if [ ! -f "$HOOK" ]; then
    cat > "$HOOK" <<EOF
// Spielt die Proxmox-UI-Erweiterung $NAME nach Paket-Updates neu ein
DPkg::Post-Invoke { "if [ -x $SRC_DIR/install.sh ]; then $SRC_DIR/install.sh --hook || true; fi"; };
EOF
    say "APT-Hook angelegt: $HOOK"
fi

# 4) pveproxy neu laden, damit die geänderte Vorlage gilt
if [ "$CHANGED" = 1 ]; then
    systemctl reload-or-restart pveproxy
    say "Vorlage aktualisiert, pveproxy neu geladen."
    [ "$HOOK_MODE" = 1 ] && echo "[$NAME] nach Update neu eingespielt."
fi

say "Fertig. Weboberfläche neu laden (Strg+F5) → Node → Übersicht."
