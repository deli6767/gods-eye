// Map module: Greg's clustered teal-black map (kit/map-style/ge-map.js -> window.GE) built from loadCams().
// App-facing API (keep this if you swap the map again):
//   createMap(el, { cams, onAction(act, camId) }) -> { setState(id, 'idle'|'scanning'|'hit'), resetStates(), focus(id), flyToRegion(key), provider }
// Popup buttons carry data-ge-act="view"|"scan" and data-cam="<id>" and are routed to onAction.

const REGION_PREFIX = { london: "London", california: "California", nyc: "New York" };

export function createMap(el, { cams, onAction }) {
  const L = window.L, GE = window.GE;
  const map = L.map(el, { zoomControl: false, attributionControl: false, minZoom: 1, maxZoom: 18, worldCopyJump: true,
    center: [38, -55], zoom: window.innerWidth < 600 ? 1 : 2 });
  L.control.zoom({ position: "bottomright" }).addTo(map);
  L.control.attribution({ prefix: false }).addTo(map); // attribution stays visible
  const bm = GE.basemap(L, map);
  GE.bindZoomClasses(map);
  const group = GE.clusterGroup(L).addTo(map);
  GE.attachCamPopup(L, map, group);

  // Public site: no proxy, so readable:false cams (NYC) stay dim "view only" dots.
  const markers = GE.camMarkers(L, cams);
  group.addLayers(markers);
  const byId = new Map(markers.map((m) => [m.options.cam.id, m]));
  const touched = new Set();

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ge-act]");
    if (b && onAction) onAction(b.dataset.geAct, b.dataset.cam);
  });

  return {
    provider: bm.provider,
    setState(id, state) {
      const m = byId.get(id);
      if (!m) return;
      GE.setMarkerState(m, state);
      if (state === "idle") touched.delete(id); else touched.add(id);
    },
    resetStates() { for (const id of touched) { const m = byId.get(id); if (m) GE.setMarkerState(m, "idle"); } touched.clear(); },
    focus(id) {
      const m = byId.get(id);
      if (!m) return;
      group.zoomToShowLayer(m, () => map.flyTo(m.getLatLng(), Math.max(map.getZoom(), 14), { duration: 0.8 }));
    },
    flyToRegion(key) {
      const list = key === "all" ? cams : GE.filterCams(cams, { region: REGION_PREFIX[key] });
      if (!list.length) return;
      if (key === "all") map.flyTo([38, -55], window.innerWidth < 600 ? 1 : 2, { duration: 1 });
      else map.flyToBounds(L.latLngBounds(list.map((c) => [c.lat, c.lon])), { padding: [30, 30], duration: 1.2, maxZoom: 13 });
    },
    invalidate() { map.invalidateSize(); },
    flyToCams(list) {
      if (!list.length) return;
      if (list.length === cams.length) { map.flyTo([38, -55], window.innerWidth < 600 ? 1 : 2, { duration: 1 }); return; }
      let s = 90, w = 180, n = -90, e = -180;
      for (const c of list) { if (c.lat < s) s = c.lat; if (c.lat > n) n = c.lat; if (c.lon < w) w = c.lon; if (c.lon > e) e = c.lon; }
      map.flyToBounds([[s, w], [n, e]], { padding: [30, 30], duration: 1.2, maxZoom: 13 });
    },
    inView(c) { return map.getBounds().contains([c.lat, c.lon]); },
    onMove(fn) { map.on("moveend", fn); },
  };
}
