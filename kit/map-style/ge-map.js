/* GOD'S EYE - map-style/ge-map.js
   Tiny optional helper for Leaflet. Plain JS, no build step, works from file:// and localhost.
   It only makes art + glue (basemap layer, marker icons, cluster bubbles, camera markers). No scanner logic.

   GE.basemap(L, map, opts)          adds the dark basemap -> { layer, provider, attribution }
   GE.markerIcon(L, state)           shared L.divIcon for 'idle' | 'scanning' | 'hit' | 'view'
   GE.setMarkerState(marker, state)  swap a marker's look (unscannable 'view' markers refuse 'scanning' / 'hit')
   GE.isScannable(cam, opts)         true if readable===true OR reachable through the local proxy (opts.proxyAvailable)
   GE.setScanOptions(opts)           default scan options for every helper (e.g. { proxyAvailable: true })
   GE.clusterGroup(L, opts)          L.markerClusterGroup tuned for ~5k markers on a phone
   GE.camMarkers(L, cams, opts)      loadCams() output -> array of markers (readable -> idle, not readable -> view)
   GE.filterCams(cams, filter)       optional source / region / readable filter
   GE.attachCamPopup(L, map, group, opts)  ONE shared popup for every camera marker
   GE.bindZoomClasses(map)           adds ge-z-world / ge-z-region / ge-z-city to the map container
*/
(function (g) {
  'use strict';
  var ATTR = {
    openfreemap: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    carto: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors, &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>',
    osm: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  };
  var URLS = {
    carto: 'https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png',   // needs ?key=YOUR_FREE_KEY (CARTO changed this in 2026)
    osm: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  };
  var STATES = ['idle', 'scanning', 'hit', 'view'];
  /* Hosts the local proxy (gods-eye-feeds/proxy.py and gods-eye/serve.py) forwards to. Keep in step with ALLOWED_HOSTS there. */
  var PROXY_HOSTS = { 'webcams.nyctmc.org': 1, 'cwwp2.dot.ca.gov': 1, 's3-eu-west-1.amazonaws.com': 1 };
  var scanDefaults = {};
  function setScanOptions(o) { scanDefaults = o || {}; return scanDefaults; }
  function mergeOpts(o) { var r = {}, k; for (k in scanDefaults) r[k] = scanDefaults[k]; for (k in (o || {})) r[k] = o[k]; return r; }
  function hostOf(u) { try { return new URL(u, 'https://x.invalid/').hostname.toLowerCase(); } catch (e) { return ''; } }
  /* opts: { proxyAvailable: true }         -> readable:false cams whose snapshot host the proxy allows count as scannable
             { proxySources: ['nycdot'] }   -> ... or whose source is listed
             { proxyHosts: [...] }          -> replace the default proxy host list
             { scannable: function(cam) }   -> full override, return true/false */
  function isScannable(cam, opts) {
    if (!cam) return false;
    opts = mergeOpts(opts);
    if (typeof opts.scannable === 'function') return !!opts.scannable(cam);
    if (cam.readable === true) return true;
    if (cam.readable !== false) return true;                       // cams without the field (placeholders) behave as before
    if (cam.proxy === true || cam.proxied === true || cam.proxyUrl) return true;   // explicitly marked as proxied
    if (!opts.proxyAvailable) return false;
    if (opts.proxySources && opts.proxySources.indexOf(cam.source) >= 0) return true;
    var hosts = opts.proxyHosts || null, h = hostOf(cam.snapshotUrl);
    return hosts ? hosts.indexOf(h) >= 0 : !!PROXY_HOSTS[h];
  }

  function hasWebGL() {
    try { var c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; }
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* opts.provider: 'auto' (default) | 'openfreemap' | 'carto' | 'osm'
     opts.cartoKey: free CARTO basemaps key (only for provider 'carto')
     opts.style: style object/URL for OpenFreeMap (defaults to window.GE_MAP_STYLE, else OpenFreeMap's own 'dark') */
  function basemap(L, map, opts) {
    opts = opts || {};
    var p = opts.provider || 'auto', layer;
    if (p === 'auto') p = (L.maplibreGL && g.maplibregl && hasWebGL()) ? 'openfreemap' : 'osm';
    if (p === 'openfreemap' && !(L.maplibreGL && g.maplibregl && hasWebGL())) p = 'osm';
    map.getContainer().classList.add('ge-map');
    if (p === 'openfreemap') {
      layer = L.maplibreGL({ style: opts.style || g.GE_MAP_STYLE || 'https://tiles.openfreemap.org/styles/dark', attribution: ATTR.openfreemap });
    } else if (p === 'carto') {
      layer = L.tileLayer(URLS.carto + (opts.cartoKey ? '?key=' + encodeURIComponent(opts.cartoKey) : ''), { attribution: ATTR.carto, subdomains: 'abcd', maxZoom: 20, detectRetina: true });
    } else {
      layer = L.tileLayer(URLS.osm, { attribution: ATTR.osm, maxZoom: 19, className: 'ge-tiles-dark' });
    }
    layer.addTo(map);
    return { layer: layer, provider: p, attribution: ATTR[p] };
  }

  var GLYPH = '<rect x="13.5" y="19" width="15" height="10.5" rx="2" class="ge-m-lens"/><path d="M28.5,22.5 L34.5,19.5 V29 L28.5,26 Z"/><path d="M21,29.5 V33.5 M17,33.5 H25"/>';
  var HTML = '<div class="ge-marker__body"><svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<circle class="ge-m-sel" cx="24" cy="24" r="23" /><circle class="ge-m-dash" cx="24" cy="24" r="21.5" />' +
    '<path class="ge-m-sweep" d="M24,24 L24,4 A20,20 0 0 1 39,10.5 Z" /><circle class="ge-m-ring" cx="24" cy="24" r="17" />' +
    '<g class="ge-m-glyph">' + GLYPH + '</g></svg></div><span class="ge-marker__pulse"></span>';
  var ICONS = {};   // one shared icon object per state (5k markers share 4 icons)
  function markerIcon(L, state) {
    state = STATES.indexOf(state) < 0 ? 'idle' : state;
    if (!ICONS[state]) ICONS[state] = L.divIcon({ className: 'ge-marker ge-marker--' + state, html: HTML, iconSize: [40, 40], iconAnchor: [20, 20], popupAnchor: [0, -18] });
    return ICONS[state];
  }
  function setMarkerState(marker, state) {
    var L = g.L;
    var cam = marker.options.cam, ok;
    if (marker.options.geScannable != null) ok = marker.options.geScannable;
    else if (cam) ok = isScannable(cam);
    else ok = marker.options.geState !== 'view';                    // plain markers without camera data keep the old rule
    if (!ok && state !== 'view') return;                            // unscannable cameras never scan / hit
    marker.options.geState = state;
    marker.setIcon(markerIcon(L, state));
    var grp = marker.__parent && marker.__parent._group;
    if (grp && grp.refreshClusters) grp.refreshClusters(marker);   // so a cluster turns red when one child gets a hit
  }

  /* Cluster bubble. Classes: ge-cluster ge-cluster--s|m|l, plus --hit (red + hit badge) or --view (all children view-only, dim). */
  function clusterGroup(L, opts) {
    opts = opts || {};
    var base = {
      showCoverageOnHover: false, spiderfyOnMaxZoom: true, zoomToBoundsOnClick: true,
      maxClusterRadius: 60, disableClusteringAtZoom: 16,
      chunkedLoading: true, chunkInterval: 80, chunkDelay: 30,   // keeps phones responsive while ~5k markers go in
      removeOutsideVisibleBounds: true, animate: true, animateAddingMarkers: false,
      iconCreateFunction: function (cluster) {
        var n = cluster.getChildCount(), kids = cluster.getAllChildMarkers(), hits = 0, view = 0, i, st;
        for (i = 0; i < kids.length; i++) { st = kids[i].options.geState; if (st === 'hit') hits++; else if (st === 'view') view++; }
        var size = n < 10 ? 's' : (n < 100 ? 'm' : (n < 1000 ? 'l' : 'xl')), px = { s: 38, m: 46, l: 56, xl: 66 }[size];
        var cls = 'ge-cluster ge-cluster--' + size + (hits ? ' ge-cluster--hit' : (view === n ? ' ge-cluster--view' : ''));
        var label = n >= 10000 ? Math.round(n / 1000) + 'k' : (n >= 1000 ? (n / 1000).toFixed(1).replace('.0', '') + 'k' : n);
        return L.divIcon({ html: '<div class="' + cls + '">' + label + (hits ? '<i class="ge-cluster__badge">' + hits + '</i>' : '') + '</div>', className: 'ge-cluster-icon', iconSize: [px, px] });
      }
    };
    for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) base[k] = opts[k];
    return L.markerClusterGroup(base);
  }

  /* cams = loadCams() output. readable:true -> 'idle' (can scan), readable:false -> 'view' (dim, view-only). */
  function filterCams(cams, f) {
    f = f || {};
    var src = f.sources && f.sources.length ? f.sources : null, rg = f.region ? String(f.region).toLowerCase() : null;
    return cams.filter(function (c) {
      if (src && src.indexOf(c.source) < 0) return false;                                  // source: 'tfl' | 'caltrans' | 'nycdot'
      if (rg && String(c.region).toLowerCase().indexOf(rg) !== 0) return false;             // region prefix: 'London', 'California', 'New York'
      if (f.readableOnly && !c.readable) return false;
      if (f.scannableOnly && !isScannable(c, f)) return false;                  // like readableOnly, but counts cams reachable through the proxy
      if (f.country && c.country !== f.country) return false;
      return true;
    });
  }
  /* opts also takes the isScannable options: { proxyAvailable, proxySources, proxyHosts, scannable } */
  function camMarkers(L, cams, opts) {
    opts = opts || {};
    var list = opts.filter ? filterCams(cams, opts.filter) : cams, out = new Array(list.length), i, c, st, m, ok;
    for (i = 0; i < list.length; i++) {
      c = list[i]; ok = isScannable(c, opts); st = ok ? 'idle' : 'view';
      m = L.marker([c.lat, c.lon], { icon: markerIcon(L, st), geState: st, geScannable: ok, cam: c, keyboard: false, riseOnHover: false });
      out[i] = m;
    }
    return out;
  }
  function camPopupHTML(cam, extra, opts) {
    var view = !isScannable(cam, opts);
    return '<div class="ge-popup__head"><span class="ge-popup__title">' + esc(cam.name) + '</span><span class="ge-popup__sub">' + esc(cam.region) + ' &middot; ' + esc(cam.source) + '</span></div>' +
      '<img class="ge-popup__thumb" alt="" loading="lazy" src="' + esc(cam.snapshotUrl) + '">' +
      '<div class="ge-popup__body"><div class="ge-popup__row"><span>Mode</span><span class="' + (view ? 'ge-dim' : 'ge-glow-text') + '">' + (view ? 'view only' : 'scannable') + '</span></div>' + (extra || '') + '</div>' +
      '<div class="ge-popup__actions"><button class="ge-btn ge-btn--sm" data-ge-act="view" data-cam="' + esc(cam.id) + '">View</button>' +
      (view ? '' : '<button class="ge-btn ge-btn--sm ge-btn--primary" data-ge-act="scan" data-cam="' + esc(cam.id) + '">Scan</button>') + '</div>';
  }
  /* One popup object for all markers (cheap). opts.html(cam) can replace the default content. */
  function attachCamPopup(L, map, group, opts) {
    opts = opts || {};
    var popup = L.popup({ className: 'ge-popup', maxWidth: 260, autoPanPadding: [20, 70] });
    group.on('click', function (e) {
      var cam = e.layer && e.layer.options && e.layer.options.cam; if (!cam) return;
      popup.setLatLng(e.layer.getLatLng()).setContent(opts.html ? opts.html(cam) : camPopupHTML(cam, '', opts)).openOn(map);
      var el = popup.getElement(); if (el) el.classList.toggle('ge-popup--hit', e.layer.options.geState === 'hit');
    });
    return popup;
  }

  function bindZoomClasses(map) {
    var c = map.getContainer();
    function apply() {
      var z = map.getZoom();
      c.classList.remove('ge-z-world', 'ge-z-region', 'ge-z-city');
      c.classList.add(z <= 4 ? 'ge-z-world' : (z <= 9 ? 'ge-z-region' : 'ge-z-city'));
    }
    map.on('zoomend', apply); apply();
  }

  g.GE = { basemap: basemap, markerIcon: markerIcon, setMarkerState: setMarkerState, clusterGroup: clusterGroup, camMarkers: camMarkers, filterCams: filterCams,
           camPopupHTML: camPopupHTML, isScannable: isScannable, setScanOptions: setScanOptions, attachCamPopup: attachCamPopup, bindZoomClasses: bindZoomClasses, ATTRIBUTION: ATTR };
})(window);
