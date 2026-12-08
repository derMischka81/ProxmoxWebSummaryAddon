# Proxmox VE: CPU & RAM usage per guest

**English** | [Deutsch](README.de.md)

The node summary in the Proxmox VE web UI shows CPU and memory usage only for the host as a whole. This add-on adds two **stacked charts** that show how much each VM and container contributes:

- **CPU share by VM/container**: each guest's share of the host CPU, plus the remaining host load
- **RAM usage by VM/container**: memory per guest, ZFS ARC, plus the remaining host usage

![CPU share by guest](screenshots/cpu-by-guest.png)

![RAM usage by guest](screenshots/ram-by-guest.png)

<sub>The screenshots use made-up demo data.</sub>

## Features

- Charts appear directly below the built-in **CPU Usage** and **Memory usage** charts
- Follow the timeframe selector at the top right (hour, day, week, month, year; average/maximum)
- Tooltip shows all guests at the hovered point in time, with color, value and total; the area under the cursor is highlighted
- Same color for a guest in both charts; guests without load in the selected timeframe (e.g. stopped ones) are hidden
- Refreshes every 60 seconds and when you return to the summary tab
- **Frontend only:** uses the existing API endpoints (`rrddata`). No changes to the Proxmox backend, no extra services, no database

## How the values are calculated

Proxmox stores a guest's CPU usage relative to **its own** vCPUs. To get the share of the host:

```
share of host = cpu_guest × vCPUs_guest / cores_host
host (rest)   = cpu_host − sum of all guest shares
```

Example: a VM with 2 vCPUs at 60 % on a 4-core host = 30 % of the host.

For memory:

- **VMs:** memory actually used on the host (`memhost`, available since PVE 9), otherwise the guest's own view (`mem`)
- **Containers:** used memory (`mem`)
- **ZFS ARC:** separate area, only shown when ZFS is in use
- **Host (rest):** `memused_host − sum of guests − ZFS ARC`

Note: VMs with PCI(e) passthrough usually have their entire assigned memory pinned, so they show up at their full size.

## Compatibility

| Proxmox VE | Status |
|---|---|
| 9.3 | tested |
| other 9.x | expected to work (same code base) |
| 7.x, 8.x | expected to work, not tested on a real system: the node summary is built the same way (checked in the source). Differences: no separate ZFS ARC area (ARC is part of "Host (rest)"), and VM memory comes from the guest's own view (`mem`), because `memhost` was only added in PVE 9 |
| 6.x and older | not supported |

The add-on hooks into the class `PVE.node.Summary`. If a Proxmox update changes it substantially, the charts are simply missing; the rest of the web UI keeps working, since all errors are caught.

## Installation

Run as **root on the Proxmox host**:

```bash
git clone https://github.com/derMischka81/ProxmoxWebSummaryAddon.git /root/ProxmoxWebSummaryAddon
cd /root/ProxmoxWebSummaryAddon
chmod +x install.sh uninstall.sh
./install.sh
```

`chmod +x` makes the scripts executable. This is needed if you downloaded the files as a ZIP or copied them without their permissions; after `git clone` they are usually executable already. Alternatively, run them with `bash install.sh`. The APT hook requires `install.sh` to stay executable, otherwise it skips silently.

The files are used directly from this folder; keep it, because the APT hook (see below) refers to it. You can clone to any other location as well.

Then reload the web UI with **Ctrl+F5** and open *Datacenter → your node → Summary*.

Tip: with *Summary columns: 1* (user menu at the top right → My Settings) the charts are stacked vertically at full width.

### What `install.sh` does

1. Installs `cpu-by-guest.js` to `/usr/share/pve-manager/js/`
2. Adds **one line** to `/usr/share/pve-manager/index.html.tpl` that loads the script, with a version parameter so browsers fetch the new version
3. Creates an APT hook (`/etc/apt/apt.conf.d/99pve-cpu-by-guest`) that runs `install.sh` from this folder after each package update, because `pve-manager` updates overwrite the template
4. Restarts `pveproxy`

Running the script again is safe. If you move the folder, run `./install.sh` again from the new location; the hook is updated automatically.

### Update

```bash
cd /root/ProxmoxWebSummaryAddon
git pull
./install.sh
```

## Uninstall

```bash
/root/ProxmoxWebSummaryAddon/uninstall.sh
```

This removes the template line, the JS file and the APT hook, and then restarts `pveproxy`. Afterwards you can delete the folder (`rm -rf /root/ProxmoxWebSummaryAddon`).

## Troubleshooting

- **Charts don't appear:** Reload with Ctrl+F5. Open the browser console (F12); all messages from the add-on start with `[cpu-by-guest]`.
- **Gone after an update:** Check that the hook exists (`ls /etc/apt/apt.conf.d/99pve-cpu-by-guest`), or simply run `/root/ProxmoxWebSummaryAddon/install.sh` again.
- **Web UI misbehaves:** Run `uninstall.sh`. Everything is back to the original state, and please open an issue with the console output.

## Files

| File | Purpose |
|---|---|
| `cpu-by-guest.js` | The add-on (ExtJS, runs in the browser) |
| `install.sh` | Install / update, sets up the APT hook |
| `uninstall.sh` | Removes everything |

## Disclaimer

This is an unofficial modification of the Proxmox VE web UI and is not affiliated with Proxmox Server Solutions GmbH. Use at your own risk.

## License

[MIT](LICENSE)

🥙 [paypal.me/dermischka](https://paypal.me/dermischka)
