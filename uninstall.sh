#!/bin/bash
# Entfernt die Erweiterung "CPU-Anteil nach VM/Container" vollständig.
set -euo pipefail

NAME=cpu-by-guest
TPL=/usr/share/pve-manager/index.html.tpl

[ "$(id -u)" = 0 ] || { echo "Bitte als root ausführen." >&2; exit 1; }

rm -f /etc/apt/apt.conf.d/99pve-cpu-by-guest
sed -i "\#/pve2/js/$NAME.js#d" "$TPL"
rm -f "/usr/share/pve-manager/js/$NAME.js"
systemctl reload-or-restart pveproxy
rm -rf /root/pve-cpu-by-guest

echo "Entfernt. Weboberfläche neu laden (Strg+F5)."
