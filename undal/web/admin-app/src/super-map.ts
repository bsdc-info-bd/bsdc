/**
 * Full-Screen Live Super Map (Leaflet + OSM + Ephemeral Cloudflare D1 Riders)
 */
import L from 'leaflet';

export interface LiveRiderPin {
  rider_id: string;
  vehicle_type: 'MOTORBIKE' | 'BICYCLE';
  lat: number;
  lng: number;
  heading: number;
  speed_kmh: number;
  active_order_count: number;
}

export function mountSuperMap(container: HTMLElement): {
  renderRiders: (riders: LiveRiderPin[]) => void;
} {
  const map = L.map(container).setView([24.8949, 91.8687], 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  const riderLayer = L.layerGroup().addTo(map);

  return {
    renderRiders(riders: LiveRiderPin[]) {
      riderLayer.clearLayers();
      for (const r of riders) {
        const icon = L.divIcon({
          className: 'undal-rider-marker',
          html: `<div style="transform:rotate(${r.heading}deg);background:#06c167;color:#fff;padding:4px 7px;border-radius:999px;font-size:11px;font-weight:700;white-space:nowrap;">${
            r.vehicle_type === 'MOTORBIKE' ? 'MOTO' : 'BIKE'
          }</div>`
        });
        L.marker([r.lat, r.lng], { icon })
          .bindPopup(
            `<strong>Rider ${r.rider_id}</strong><br/>${r.vehicle_type} · ${r.speed_kmh} km/h<br/>Active Orders: ${r.active_order_count}`
          )
          .addTo(riderLayer);
      }
    }
  };
}
