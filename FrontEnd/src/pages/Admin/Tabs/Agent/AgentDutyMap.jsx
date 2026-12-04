import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export default function AgentDutyMap({ points, segments }) {
  const container = useRef(null);
  const mapRef = useRef(null);
  useEffect(() => {
    const map = L.map(container.current).setView([22.57, 88.36], 11);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    mapRef.current = map;
    return () => { mapRef.current = null; map.remove(); };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    const layers = L.layerGroup().addTo(map);
    const places = points.map(point => [point.latitude, point.longitude]);
    for (const segment of segments || []) {
      L.polyline(segment.map(index => places[index]), { color: "#2563eb", weight: 3 }).addTo(layers);
    }
    const markerIndices = segments && points.length > 2 ? [0, points.length - 1] : points.map((_, index) => index);
    for (const index of markerIndices) {
      const point = points[index];
      const tip = document.createElement("span");
      tip.textContent = `${point.name || (index === 0 ? "First reading" : "Last reading")} · ${new Date(point.capturedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`;
      L.circleMarker(places[index], { radius: 8, fillOpacity: 0.85, color: point.stale ? "#64748b" : "#047857" }).bindPopup(tip).addTo(layers);
    }
    if (places.length) {
      const bounds = L.latLngBounds(places);
      if (!map.getBounds().contains(bounds) || !map.getContainer().dataset.fitted) {
        map.fitBounds(bounds, { padding: [24, 24], maxZoom: 16 });
        map.getContainer().dataset.fitted = "true";
      }
    }
    return () => layers.remove();
  }, [points, segments]);
  return <div ref={container} role="region" aria-label="Agent location map" className="relative z-0 h-80 w-full rounded-xl bg-slate-100" />;
}
