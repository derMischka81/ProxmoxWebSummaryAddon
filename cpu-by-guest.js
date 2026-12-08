/*
 * pve-cpu-by-guest
 * Fügt der Node-Übersicht (Datacenter → <Node> → Übersicht) zwei gestapelte
 * Diagramme hinzu: CPU-Anteil und RAM-Belegung je VM/Container plus "Host (Rest)".
 *
 * CPU: Proxmox speichert die Gast-CPU relativ zu den vCPUs des Gastes.
 *   Anteil am Host = cpu_gast * maxcpu_gast / maxcpu_host
 *   Host (Rest)    = cpu_host - Summe(Anteile)
 * RAM: VMs mit memhost (auf dem Host belegt), Container mit mem.
 *   Host (Rest)    = memused_host - Summe(Gäste) - ZFS ARC
 *
 * Nur Frontend, nutzt vorhandene API-Endpunkte (rrddata). Jeder Fehler wird
 * abgefangen, damit die normale Oberfläche nie beeinträchtigt wird.
 */
(function() {
    'use strict';

    var REFRESH_MS = 60 * 1000;
    // Klar unterscheidbare Farbtöne für Gäste; ZFS ARC und Host-Rest in Grau
    var COLORS = [
	'#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#b07aa1', '#edc948',
	'#9c755f', '#ff9da7', '#76b7b2', '#2f4b7c', '#a0cbe8', '#8cd17d',
    ];
    var ARC_COLOR = '#6b6b6b';
    var HOST_COLOR = '#c4c4c4';

    function log(msg, err) {
	if (window.console) {
	    console.warn('[cpu-by-guest] ' + msg, err || '');
	}
    }

    // Promise-Wrapper um Proxmox.Utils.API2Request
    function api(url) {
	return new Promise(function(resolve, reject) {
	    Proxmox.Utils.API2Request({
		url: url,
		method: 'GET',
		success: function(response) { resolve(response.result.data); },
		failure: function(response) { reject(new Error(response.htmlStatus || 'API-Fehler')); },
	    });
	});
    }

    // Gewählter Zeitraum aus dem Selektor oben rechts (state 'proxmoxRRDTypeSelection')
    function getTimeframe() {
	var tf = 'hour', cf = 'AVERAGE';
	try {
	    var st = Ext.state.Manager.get('proxmoxRRDTypeSelection');
	    if (st) {
		if (st.timeframe) {
		    tf = st.timeframe;
		    cf = st.cf || cf;
		} else if (st.id) {
		    tf = String(st.id).replace(/max$/, '');
		    cf = /max$/.test(st.id) ? 'MAX' : 'AVERAGE';
		}
	    }
	} catch (e) { /* Standardwerte */ }
	return { timeframe: tf, cf: cf };
    }

    function dateFormatFor(tf) {
	switch (tf) {
	    case 'hour': return 'H:i';
	    case 'day': return 'H:i';
	    case 'week': return 'D H:i';
	    case 'month': return 'd.m.';
	    default: return 'm/Y';
	}
    }

    function loadData(node) {
	var t = getTimeframe();
	var q = '?timeframe=' + t.timeframe + '&cf=' + t.cf;

	return api('/cluster/resources?type=vm').then(function(res) {
	    var guests = (res || []).filter(function(g) {
		return g.node === node && !g.template && (g.type === 'qemu' || g.type === 'lxc');
	    });
	    guests.sort(function(a, b) { return a.vmid - b.vmid; });

	    var reqs = [api('/nodes/' + node + '/rrddata' + q)];
	    guests.forEach(function(g) {
		reqs.push(api('/nodes/' + node + '/' + g.type + '/' + g.vmid + '/rrddata' + q)
		    .catch(function() { return []; }));
	    });

	    return Promise.all(reqs).then(function(results) {
		return { timeframe: t.timeframe, nodeRrd: results[0] || [], guests: guests, guestRrds: results.slice(1) };
	    });
	});
    }

    var GiB = 1024 * 1024 * 1024;
    function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

    // Kennzahlen: je Diagramm, wie Host- und Gastwerte berechnet werden
    var METRICS = [{
	itemId: 'cpuByGuest',
	title: 'CPU-Anteil nach VM/Container',
	// hinter das Diagramm mit dem Feld 'cpu' (CPU-Auslastung)
	afterField: 'cpu',
	hostUsed: function(n) { return num(n.cpu) === null ? null : n.cpu * 100; },
	guestValue: function(p, g, n) {
	    if (num(p.cpu) === null || !n.maxcpu) { return null; }
	    return p.cpu * (p.maxcpu || g.maxcpu || n.maxcpu) / n.maxcpu * 100;
	},
	extras: [],
	axisMax: function() { return null; },
	axisLabel: function(v) { return Ext.util.Format.number(v, '0.#') + ' %'; },
	format: function(v) { return Ext.util.Format.number(v, '0.0') + ' %'; },
    }, {
	itemId: 'memByGuest',
	title: 'RAM-Belegung nach VM/Container',
	afterField: 'memused',
	hostUsed: function(n) { return num(n.memused) === null ? null : n.memused / GiB; },
	// VMs: tatsächlich auf dem Host belegter Speicher (memhost), sonst Gastsicht (mem)
	guestValue: function(p, g) {
	    var v = g.type === 'qemu' && num(p.memhost) !== null ? p.memhost : num(p.mem);
	    return v === null ? null : v / GiB;
	},
	extras: [{
	    field: 'arc', title: 'ZFS ARC', color: ARC_COLOR,
	    value: function(n) { return num(n.arcsize) === null ? 0 : n.arcsize / GiB; },
	}],
	axisMax: function(rows) {
	    var m = 0;
	    rows.forEach(function(r) { if (r._n.memtotal > m) { m = r._n.memtotal; } });
	    return m ? m / GiB : null;
	},
	axisLabel: function(v) { return Ext.util.Format.number(v, '0.#') + ' GiB'; },
	format: function(v) { return Proxmox.Utils.format_size(v * GiB); },
    }];

    // Feste Farbe je Gast, damit ein Gast in beiden Diagrammen gleich aussieht
    function guestColor(d, g) {
	if (!d.active) {
	    d.active = d.guests.filter(function(x, i) {
		return (d.guestRrds[i] || []).some(function(p) {
		    return p.cpu > 0 || p.mem > 0 || p.memhost > 0;
		});
	    });
	}
	var idx = d.active.indexOf(g);
	return COLORS[(idx < 0 ? d.guests.indexOf(g) : idx) % COLORS.length];
    }

    // Baut die Store-Daten: eine Zeile pro Zeitpunkt, eine Spalte pro Gast
    function buildRows(d, m) {
	var byTime = {};
	var rows = [];
	d.nodeRrd.forEach(function(n) {
	    if (n.time === undefined || m.hostUsed(n) === null) { return; }
	    var row = { time: new Date(n.time * 1000), _n: n };
	    byTime[n.time] = row;
	    rows.push(row);
	});

	var series = [];
	d.guests.forEach(function(g, i) {
	    var key = 'g' + g.vmid;
	    var hasValue = false;
	    (d.guestRrds[i] || []).forEach(function(p) {
		var row = byTime[p.time];
		if (!row) { return; }
		var v = m.guestValue(p, g, row._n);
		if (v !== null && isFinite(v) && v > 0) {
		    row[key] = v;
		    hasValue = true;
		}
	    });
	    if (hasValue) {
		series.push({
		    field: key,
		    title: g.vmid + ' ' + (g.name || '') + (g.type === 'lxc' ? ' (CT)' : ''),
		    color: guestColor(d, g),
		});
	    }
	});

	m.extras.forEach(function(x) {
	    var any = false;
	    rows.forEach(function(row) {
		row[x.field] = x.value(row._n);
		if (row[x.field] > 0) { any = true; }
	    });
	    if (any) { series.push({ field: x.field, title: x.title, color: x.color }); }
	});

	rows.forEach(function(row) {
	    var sum = 0;
	    series.forEach(function(s) {
		if (row[s.field] === undefined) { row[s.field] = 0; }
		sum += row[s.field];
	    });
	    var host = m.hostUsed(row._n) - sum;
	    row.host = host > 0 ? host : 0;
	});

	series.push({ field: 'host', title: 'Host (Rest)', color: HOST_COLOR });
	return { rows: rows, series: series };
    }

    function createChart(m, built, store, timeframe) {
	var fields = built.series.map(function(s) { return s.field; });
	var titles = built.series.map(function(s) { return s.title; });
	var colors = built.series.map(function(s) { return s.color; });
	var max = m.axisMax(built.rows);

	var valueAxis = {
	    type: 'numeric',
	    position: 'left',
	    minimum: 0,
	    grid: true,
	    renderer: function(axis, label) { return m.axisLabel(label); },
	};
	if (max) { valueAxis.maximum = max; }

	var chart = Ext.create('Ext.chart.CartesianChart', {
	    store: store,
	    animation: false,
	    insetPadding: { top: 10, left: 0, right: 15, bottom: 0 },
	    legend: { docked: 'bottom' },
	    axes: [valueAxis, {
		type: 'time',
		position: 'bottom',
		fields: ['time'],
		dateFormat: dateFormatFor(timeframe),
		grid: true,
	    }],
	    series: [{
		type: 'area',
		xField: 'time',
		yField: fields,
		title: titles,
		colors: colors,
		stacked: true,
		style: { opacity: 0.9, lineWidth: 1 },
	    }],
	});
	attachTooltip(chart, m, built.series);
	return chart;
    }

    // Eigener Tooltip: Zeitpunkt aus der x-Position, Fläche aus der y-Position.
    // (Die eingebaute Trefferprüfung der Flächen liefert teils falsche Zeitpunkte.)
    function attachTooltip(chart, m, series) {
	var tip = null;

	function hide() { if (tip) { tip.hide(); } }

	function onMove(e) {
	    var store = chart.getStore();
	    var surface = chart.getSurface('series');
	    var rect = surface && surface.getRect();
	    var axes = chart.getAxes();
	    if (!store || !store.getCount() || !rect || !rect[2] || !rect[3]) { return hide(); }

	    var origin = chart.bodyElement ? chart.bodyElement.getXY() : chart.el.getXY();
	    var xy = e.getXY();
	    var px = xy[0] - origin[0] - rect[0];
	    var py = xy[1] - origin[1] - rect[1];
	    if (px < 0 || py < 0 || px > rect[2] || py > rect[3]) { return hide(); }

	    // Nächster Messpunkt zur Mausposition
	    var xr = axes[1].getRange();
	    var t = xr[0] + px / rect[2] * (xr[1] - xr[0]);
	    var best = null, bestDist = Infinity;
	    store.each(function(r) {
		var dist = Math.abs(r.get('time').getTime() - t);
		if (dist < bestDist) { bestDist = dist; best = r; }
	    });
	    if (!best) { return hide(); }

	    // Wert an der Mausposition → Fläche darunter
	    var yr = axes[0].getRange();
	    var v = yr[0] + (1 - py / rect[3]) * (yr[1] - yr[0]);
	    var cum = 0, hovered = null, total = 0;
	    series.forEach(function(s) {
		var val = best.get(s.field) || 0;
		if (hovered === null && v >= cum && v < cum + val) { hovered = s.field; }
		cum += val;
	    });
	    total = cum;

	    var html = '<div style="font-weight:bold;margin-bottom:4px">' +
		Ext.Date.format(best.get('time'), 'd.m.Y H:i') + '</div><table>';
	    series.slice().reverse().forEach(function(s) {
		var val = best.get(s.field) || 0;
		var on = s.field === hovered;
		html += '<tr style="' + (on ? 'font-weight:bold' : '') + '">' +
		    '<td><span style="display:inline-block;width:12px;height:12px;margin-right:6px;' +
		    'vertical-align:middle;background:' + s.color + ';border:1px solid rgba(0,0,0,.3)"></span></td>' +
		    '<td style="padding-right:12px">' + (on ? '▶ ' : '') + Ext.htmlEncode(s.title) + '</td>' +
		    '<td style="text-align:right">' + m.format(val) + '</td></tr>';
	    });
	    html += '<tr style="border-top:1px solid #888"><td></td><td>Gesamt</td>' +
		'<td style="text-align:right">' + m.format(total) + '</td></tr></table>';

	    if (!tip) {
		tip = Ext.create('Ext.tip.ToolTip', {
		    autoHide: false,
		    dismissDelay: 0,
		    showDelay: 0,
		    hideDelay: 0,
		    maxWidth: 500,
		    renderTo: Ext.getBody(),
		});
	    }
	    tip.update(html);
	    tip.showAt([xy[0] + 16, xy[1] + 16]);
	}

	chart.on('afterrender', function() {
	    chart.mon(chart.el, 'mousemove', onMove);
	    chart.mon(chart.el, 'mouseleave', hide);
	});
	chart.on('destroy', function() { if (tip) { tip.destroy(); tip = null; } });
    }

    function createPanel(m) {
	var store = Ext.create('Ext.data.Store', { fields: ['time'], data: [] });
	var lastKey = null;

	var panel = Ext.create('Ext.panel.Panel', {
	    title: m.title,
	    itemId: m.itemId,
	    columnWidth: 1,
	    minHeight: 650,
	    height: 650,
	    layout: 'fit',
	    items: [],
	});

	panel.updateData = function(d) {
	    if (panel.destroyed || panel.isDestroyed) { return; }
	    var built = buildRows(d, m);
	    var key = d.timeframe + '|' + built.series.map(function(s) { return s.field + s.title; }).join(',');
	    if (key !== lastKey) {
		// Gäste oder Zeitraum geändert → Diagramm neu aufbauen
		panel.removeAll(true);
		store.loadData(built.rows);
		panel.add(createChart(m, built, store, d.timeframe));
		lastKey = key;
	    } else {
		store.loadData(built.rows);
	    }
	};
	return panel;
    }

    // Sucht das Proxmox-Diagramm, das ein bestimmtes Feld anzeigt
    function findChart(summary, field) {
	var found = null;
	summary.query('proxmoxRRDChart').some(function(c) {
	    var f = c.fields || [];
	    var has = f.some(function(x) { return x === field || (x && x.yField === field); });
	    if (has) { found = c; }
	    return has;
	});
	return found;
    }

    function inject(summary) {
	var node = summary.pveSelNode && summary.pveSelNode.data && summary.pveSelNode.data.node;
	if (!node || summary.down('#cpuByGuest')) { return; }

	var panels = [];
	METRICS.forEach(function(m) {
	    var ref = findChart(summary, m.afterField);
	    var container = (ref && ref.up()) || summary.down('#itemcontainer');
	    if (!container) { log('Container in der Node-Übersicht nicht gefunden'); return; }
	    var pos = ref ? container.items.indexOf(ref) + 1 : container.items.getCount();
	    panels.push(container.insert(pos, createPanel(m)));
	});
	if (!panels.length) { return; }

	// Ein gemeinsamer Abruf für alle Diagramme
	var loading = false;
	function refresh() {
	    if (loading || summary.destroyed || summary.isDestroyed) { return; }
	    if (summary.rendered && !summary.isVisible(true)) { return; }
	    loading = true;
	    loadData(node).then(function(d) {
		loading = false;
		panels.forEach(function(p) {
		    try { p.updateData(d); } catch (e) { log('Diagramm-Update fehlgeschlagen', e); }
		});
	    }).catch(function(e) {
		loading = false;
		log('Laden fehlgeschlagen', e);
	    });
	}

	var timer = setInterval(refresh, REFRESH_MS);
	summary.on('destroy', function() { clearInterval(timer); });
	summary.on('afterrender', refresh);
	// Beim Zurückwechseln auf die Übersicht sofort aktualisieren
	summary.on('activate', refresh);

	// Zeitraum-Auswahl oben rechts
	try {
	    var sp = Ext.state.Manager.getProvider();
	    if (sp) {
		summary.mon(sp, 'statechange', function(prov, key) {
		    if (key === 'proxmoxRRDTypeSelection') { setTimeout(refresh, 0); }
		});
	    }
	} catch (e) { log('statechange nicht verfügbar', e); }
    }

    if (typeof Ext === 'undefined' || !Ext.ClassManager.get('PVE.node.Summary')) {
	log('PVE.node.Summary nicht gefunden – Erweiterung inaktiv');
	return;
    }

    // Original-initComponent umhüllen. Das Original wird unverändert aufgerufen,
    // sein eigenes callParent() funktioniert weiter (es hängt an der Original-Funktion).
    var proto = Ext.ClassManager.get('PVE.node.Summary').prototype;
    var origInit = proto.initComponent;
    if (typeof origInit !== 'function' || origInit.$cpuByGuest) { return; }

    var wrapped = function() {
	var result = origInit.apply(this, arguments);
	try {
	    inject(this);
	} catch (e) {
	    log('Einfügen fehlgeschlagen', e);
	}
	return result;
    };
    wrapped.$cpuByGuest = true;
    proto.initComponent = wrapped;
}());
