/**
 * Super Admin Slide-Over Entity Inspector Drawer for Live Super Map
 */
import type { LiveRiderPin } from './super-map';

export function renderInspectorDrawer(rider: LiveRiderPin | null): string {
  if (!rider) {
    return `
      <aside class="adm-card" style="margin-top:12px;">
        <h3 style="margin:0 0 6px;font-size:0.95rem;">Live Entity Inspector</h3>
        <p style="margin:0;color:var(--adm-muted);font-size:0.85rem;">
          Click any active rider or vendor marker on the Super Map to inspect live D1 telemetry,
          active OSRM route, COD cash held, and manual order intervention controls.
        </p>
      </aside>
    `;
  }

  return `
    <aside class="adm-card" style="margin-top:12px;border-color:var(--adm-crimson);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <h3 style="margin:0;font-size:1rem;">Rider ${rider.rider_id}</h3>
        <span style="padding:4px 10px;border-radius:999px;background:#06c167;color:#fff;font-size:0.75rem;font-weight:700;">
          ${rider.vehicle_type}
        </span>
      </div>
      <p style="color:var(--adm-muted);font-size:0.85rem;margin:8px 0;">
        Coords: ${rider.lat.toFixed(5)}, ${rider.lng.toFixed(5)} · Heading: ${rider.heading}° · Speed: ${rider.speed_kmh} km/h
      </p>
      <p style="font-size:0.85rem;margin:6px 0;">Active Orders: <strong>${rider.active_order_count}</strong></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
        <button class="adm-btn" data-intervene="REASSIGN">Force Reassign</button>
        <button class="adm-btn" style="background:#f59e0b;" data-intervene="UNASSIGN">Unassign</button>
        <button class="adm-btn" style="background:#dc2626;" data-intervene="CANCEL">Cancel Order</button>
      </div>
    </aside>
  `;
}
