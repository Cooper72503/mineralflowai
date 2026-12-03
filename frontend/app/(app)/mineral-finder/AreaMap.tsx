"use client";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { MapArea } from "@/lib/intelligence/discovery/parse";
import { MAP_AREA, mapAreaProblem } from "@/lib/intelligence/discovery/parse";
import { COLORS } from "../trrc-due-diligence/colors";
import styles from "./finder.module.css";
import b from "./brain.module.css";

/**
 * Draw a campaign's area on the same Leaflet/OSM stack as the Finder and Well maps: a circle (click its centre, set
 * its radius) or a polygon (click its corners, then close it). The area is passed to the parser as drawn.
 */
type Mode = "circle" | "polygon";
export default function AreaMap({ value, onChange }: { value: MapArea | null; onChange: (a: MapArea | null) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null), layer = useRef<L.LayerGroup | null>(null);
  const [mode, setMode] = useState<Mode>(value?.kind ?? "circle");
  const [radius, setRadius] = useState(value?.kind === "circle" ? String(value.radiusMiles) : "3");
  const [points, setPoints] = useState<[number, number][]>(value?.kind === "polygon" ? value.ring.map(([lng, lat]) => [lat, lng]) : []);
  const state = useRef({ mode, radius, onChange, points });
  state.current = { mode, radius, onChange, points };

  useEffect(() => {
    if (!root.current) return;
    const m = L.map(root.current).setView([31.4, -99.6], 6);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap contributors" }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    m.on("click", (e: L.LeafletMouseEvent) => {
      const s = state.current, lat = Math.round(e.latlng.lat * 1e5) / 1e5, lng = Math.round(e.latlng.lng * 1e5) / 1e5;
      if (s.mode === "circle") s.onChange({ kind: "circle", lat, lng, radiusMiles: Number(s.radius) || 3 });
      else { setPoints([...s.points, [lat, lng]]); s.onChange(null); }
    });
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, []);

  // Draw the current area (or the polygon being drawn).
  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    const style = { color: COLORS.accent, weight: 2, fillOpacity: 0.08 };
    if (value?.kind === "circle") L.circle([value.lat, value.lng], { ...style, radius: value.radiusMiles * 1609.344 }).addTo(g);
    else if (value?.kind === "polygon") L.polygon(value.ring.map(([lng, lat]) => [lat, lng] as L.LatLngTuple), style).addTo(g);
    else if (points.length) {
      L.polyline(points, { ...style, dashArray: "4 4" }).addTo(g);
      for (const p of points) L.circleMarker(p, { radius: 3, color: COLORS.accent, fillOpacity: 1 }).addTo(g);
    }
  }, [value, points]);

  const problem = value ? mapAreaProblem(value) : null;
  function setCircleRadius(v: string) {
    setRadius(v);
    if (value?.kind === "circle" && Number(v) > 0) onChange({ ...value, radiusMiles: Number(v) });
  }
  function closePolygon() { if (points.length >= 3) onChange({ kind: "polygon", ring: points.map(([lat, lng]) => [lng, lat]) }); }
  function clear() { setPoints([]); onChange(null); }
  return <div>
    <div className={b.row}>
      <fieldset className={b.choice}><legend>Draw</legend>
        {(["circle", "polygon"] as Mode[]).map(m => <label key={m}><input type="radio" name="area-mode" checked={mode === m} onChange={() => { setMode(m); clear(); }} />{m === "circle" ? "Circle" : "Polygon"}</label>)}
      </fieldset>
      {mode === "circle" && <label className={b.field} htmlFor="area-radius">Radius, miles (up to {MAP_AREA.maxRadiusMiles})<input id="area-radius" type="text" className={b.mono} inputMode="decimal" value={radius} onChange={e => setCircleRadius(e.target.value)} /></label>}
      {mode === "polygon" && <span className={b.inline}>
        <button type="button" className={styles.button} disabled={points.length < 3 || value?.kind === "polygon"} onClick={closePolygon}>Close polygon ({points.length} points)</button>
      </span>}
      <button type="button" className={styles.button} onClick={clear} disabled={!value && !points.length}>Clear</button>
    </div>
    <p className={styles.note}>{mode === "circle" ? "Click the map to place the circle's centre." : "Click the map to add corners, then close the polygon."}</p>
    <div ref={root} style={{ height: 360, borderRadius: 10, overflow: "hidden", border: `1px solid ${COLORS.border}`, background: COLORS.surfaceAlt, marginBottom: "0.6rem" }} aria-label="Map for drawing the campaign area" />
    {problem && <p role="alert" className={styles.error}>{problem}</p>}
  </div>;
}
