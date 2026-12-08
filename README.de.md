# Proxmox VE: CPU- und RAM-Verbrauch nach Gast

[English](README.md) | **Deutsch**

Die Node-Übersicht der Proxmox-VE-Weboberfläche zeigt CPU- und RAM-Verbrauch nur für den Host als Ganzes. Diese Erweiterung fügt zwei **gestapelte Diagramme** hinzu, die zeigen, wie viel jede VM und jeder Container beiträgt:

- **CPU-Anteil nach VM/Container**: Anteil jedes Gastes an der Host-CPU, dazu die restliche Host-Last
- **RAM-Belegung nach VM/Container**: Speicher je Gast, ZFS ARC, dazu der restliche Host-Verbrauch

![CPU-Anteil nach Gast](screenshots/cpu-by-guest.png)

![RAM-Belegung nach Gast](screenshots/ram-by-guest.png)

<sub>Die Screenshots zeigen erfundene Demo-Daten.</sub>

## Funktionen

- Die Diagramme erscheinen direkt unter den eingebauten Diagrammen **CPU Usage** und **Memory usage**
- Sie folgen der Zeitraum-Auswahl oben rechts (Stunde, Tag, Woche, Monat, Jahr; Durchschnitt/Maximum)
- Der Tooltip zeigt alle Gäste zum Zeitpunkt unter dem Mauszeiger, mit Farbe, Wert und Summe; die Fläche unter dem Mauszeiger ist hervorgehoben
- Ein Gast hat in beiden Diagrammen dieselbe Farbe; Gäste ohne Last im gewählten Zeitraum (z. B. ausgeschaltete) werden ausgeblendet
- Aktualisierung alle 60 Sekunden und beim Zurückwechseln auf die Übersicht
- **Nur Frontend:** nutzt die vorhandenen API-Endpunkte (`rrddata`). Keine Änderung am Proxmox-Backend, keine zusätzlichen Dienste, keine Datenbank

## Wie die Werte berechnet werden

Proxmox speichert die CPU-Last eines Gastes im Verhältnis zu **dessen eigenen** vCPUs. Für den Anteil am Host:

```
Anteil am Host = cpu_gast × vCPUs_gast / Kerne_host
Host (Rest)    = cpu_host − Summe aller Gast-Anteile
```

Beispiel: Eine VM mit 2 vCPUs bei 60 % auf einem Host mit 4 Kernen = 30 % des Hosts.

Für den RAM:

- **VMs:** tatsächlich auf dem Host belegter Speicher (`memhost`, seit PVE 9), sonst die Sicht des Gastes (`mem`)
- **Container:** belegter Speicher (`mem`)
- **ZFS ARC:** eigene Fläche, nur wenn ZFS genutzt wird
- **Host (Rest):** `memused_host − Summe der Gäste − ZFS ARC`

Hinweis: VMs mit PCI(e)-Passthrough haben meist ihren kompletten zugewiesenen RAM fest reserviert und erscheinen deshalb in voller Größe.

## Kompatibilität

| Proxmox VE | Status |
|---|---|
| 9.3 | getestet |
| andere 9.x | sollte funktionieren (gleiche Codebasis) |
| 7.x, 8.x | sollte funktionieren, nicht auf einem echten System getestet: Die Node-Übersicht ist gleich aufgebaut (im Quelltext geprüft). Unterschiede: keine eigene Fläche für ZFS ARC (der ARC steckt in „Host (Rest)“), und der RAM von VMs kommt aus der Sicht des Gastes (`mem`), weil es `memhost` erst seit PVE 9 gibt |
| 6.x und älter | nicht unterstützt |

Die Erweiterung hängt sich an die Klasse `PVE.node.Summary`. Ändert ein Proxmox-Update diese grundlegend, fehlen nur die Diagramme; der Rest der Oberfläche läuft weiter, weil alle Fehler abgefangen werden.

## Installation

Als **root auf dem Proxmox-Host** ausführen:

```bash
git clone https://github.com/derMischka81/ProxmoxWebSummaryAddon.git /root/ProxmoxWebSummaryAddon
cd /root/ProxmoxWebSummaryAddon
chmod +x install.sh uninstall.sh
./install.sh
```

`chmod +x` macht die Skripte ausführbar. Das ist nötig, wenn du die Dateien als ZIP heruntergeladen oder ohne ihre Rechte kopiert hast; nach `git clone` sind sie meist schon ausführbar. Alternativ startest du sie mit `bash install.sh`. Der APT-Hook setzt voraus, dass `install.sh` ausführbar bleibt, sonst überspringt er die Neuinstallation stillschweigend.

Die Dateien werden direkt aus diesem Ordner verwendet. Lass ihn bestehen, denn der APT-Hook (siehe unten) greift darauf zu. Du kannst auch an einen anderen Ort klonen.

Danach die Weboberfläche mit **Strg+F5** neu laden und *Datacenter → dein Node → Übersicht* öffnen.

Tipp: Mit *Summary columns: 1* (Benutzermenü oben rechts → My Settings) stehen die Diagramme in voller Breite untereinander.

### Was `install.sh` macht

1. Installiert `cpu-by-guest.js` nach `/usr/share/pve-manager/js/`
2. Fügt **eine Zeile** in `/usr/share/pve-manager/index.html.tpl` ein, die das Skript lädt, mit Versionsparameter, damit der Browser die neue Version holt
3. Legt einen APT-Hook an (`/etc/apt/apt.conf.d/99pve-cpu-by-guest`), der nach jedem Paket-Update `install.sh` aus diesem Ordner ausführt, weil Updates von `pve-manager` die Vorlage überschreiben
4. Startet `pveproxy` neu

Mehrfaches Ausführen ist unbedenklich. Wenn du den Ordner verschiebst, führe `./install.sh` am neuen Ort erneut aus; der Hook wird automatisch angepasst.

### Aktualisieren

```bash
cd /root/ProxmoxWebSummaryAddon
git pull
./install.sh
```

## Deinstallation

```bash
/root/ProxmoxWebSummaryAddon/uninstall.sh
```

Entfernt die Zeile in der Vorlage, die JS-Datei und den APT-Hook und startet danach `pveproxy` neu. Anschließend kann der Ordner gelöscht werden (`rm -rf /root/ProxmoxWebSummaryAddon`).

## Fehlersuche

- **Diagramme erscheinen nicht:** Mit Strg+F5 neu laden. Browser-Konsole öffnen (F12); alle Meldungen der Erweiterung beginnen mit `[cpu-by-guest]`.
- **Nach einem Update verschwunden:** Prüfen, ob der Hook existiert (`ls /etc/apt/apt.conf.d/99pve-cpu-by-guest`), oder einfach `/root/ProxmoxWebSummaryAddon/install.sh` erneut ausführen.
- **Weboberfläche verhält sich seltsam:** `uninstall.sh` ausführen. Danach ist alles im Originalzustand. Bitte ein Issue mit der Konsolenausgabe eröffnen.

## Dateien

| Datei | Zweck |
|---|---|
| `cpu-by-guest.js` | Die Erweiterung (ExtJS, läuft im Browser) |
| `install.sh` | Installieren / Aktualisieren, richtet den APT-Hook ein |
| `uninstall.sh` | Entfernt alles |

## Haftungsausschluss

Dies ist eine inoffizielle Änderung der Proxmox-VE-Weboberfläche und steht in keiner Verbindung zur Proxmox Server Solutions GmbH. Nutzung auf eigene Gefahr.

## Lizenz

[MIT](LICENSE)

🥙 [paypal.me/dermischka](https://paypal.me/dermischka)
