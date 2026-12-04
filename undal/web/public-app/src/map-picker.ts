/**
 * Interactive Leaflet + OpenStreetMap Pin Dropper for Customer Delivery Location
 */
import L from 'leaflet';

export interface PinSelection {
  lat: number;
  lng: number;
}

export function mountLocationPicker(
  container: HTMLElement,
  initial: PinSelection,
  onChange: (pos: PinSelection) => void
): { setPin: (pos: PinSelection) => void } {
  const map = L.map(container).setView([initial.lat, initial.lng], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  const marker = L.marker([initial.lat, initial.lng], { draggable: true }).addTo(map);
  marker.on('dragend', () => {
    const pos = marker.getLatLng();
    onChange({ lat: pos.lat, lng: pos.lng });
  });
  map.on('click', (e: L.LeafletMouseEvent) => {
    marker.setLatLng(e.latlng);
    onChange({ lat: e.latlng.lat, lng: e.latlng.lng });
  });

  return {
    setPin(pos: PinSelection) {
      marker.setLatLng([pos.lat, pos.lng]);
      map.setView([pos.lat, pos.lng], 15);
    }
  };
}
