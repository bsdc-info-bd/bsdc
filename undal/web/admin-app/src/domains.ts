/**
 * Undal Super Admin — 9 Enterprise Operational Domains
 */

export interface AdminDomainSpec {
  id: string;
  title: string;
  subtitle: string;
  controls: string[];
}

export const ADMIN_DOMAINS: readonly AdminDomainSpec[] = [
  {
    id: 'super-map',
    title: '1. Live Super Map',
    subtitle: 'Real-time D1 active riders, vendors, PostGIS zones & OSRM routes',
    controls: ['Live Rider Heading Layer', 'Vendor Online/Offline Pins', 'Zone Polygon Overlay', 'Manual Order Intervention']
  },
  {
    id: 'governance',
    title: '2. Governance, RBAC & WORM',
    subtitle: '5-Role RBAC, Mandatory TOTP 2FA, Session Timeouts & Immutable WORM Logs',
    controls: ['Role Permission Matrix', 'TOTP 2FA Enforcement', 'Append-Only WORM Audit Viewer', 'Tax & Region Config']
  },
  {
    id: 'geofencing',
    title: '3. Geofencing & Pricing Matrix',
    subtitle: 'OSM Polygon Templates (City Core, University Belt, Suburban Ring) & Surge Rules',
    controls: ['Polygon Zone Editor', 'SDR Surge Curve Overrides', 'Weather Premium Matrix', 'Motorbike/Bicycle Distance Tiers']
  },
  {
    id: 'dispatch',
    title: '4. Dispatch & Fleet SLA',
    subtitle: 'Pending Orders vs Idle Riders Heatmap, Batching Sliders & SLA Suspension',
    controls: ['Max Orders/Rider Slider', 'Max Detour Minutes', 'Pickup Proximity Radius', 'Force Reassign / Unassign / Cancel']
  },
  {
    id: 'vendors',
    title: '5. Vendor & Menu Moderation',
    subtitle: 'Cloudinary KYC Viewer, 5-Day/4-Hour Schedule Audit & Emergency Store Pause',
    controls: ['Restaurant Track A KYC Queue', 'Home Kitchen Track B KYC Queue', 'Global Menu Price-Cap Audit', 'Emergency Store Pause']
  },
  {
    id: 'finance',
    title: '6. Financial, Invoice & COD Desk',
    subtitle: 'Friday Rider / Saturday Vendor <1MB PDF Invoices & Rider COD Lock Approvals',
    controls: ['Weekly Invoice Verify -> Paid', 'bKash/Nagad Payout Reference Log', 'COD Selfie + TrxID Approval Queue', 'Multi-Tier Refund Attribution']
  },
  {
    id: 'order-tower',
    title: '7. Live Order Tower',
    subtitle: 'Real-Time Kanban (PENDING -> DELIVERED) & Automated Exception Flags',
    controls: ['Store Unaccepted > 2m Alert', 'Rider Stationary > 10m Alert', 'COD Cap Reached Alert', 'QR Pickup Verification Audit']
  },
  {
    id: 'growth',
    title: '8. Growth, Loyalty & Disputes',
    subtitle: 'FCM Campaigns, 25% Flash Box Rule Engine, Support Tickets & Review Moderation',
    controls: ['FCM Campaign Dispatcher', '25% Flash Box Campaign Audit', 'Live Dispute Ticket Desk', 'Review Moderation Queue']
  },
  {
    id: 'bi',
    title: '9. Executive BI & Analytics',
    subtitle: 'GMV, Net Revenue, Take Rate, ARPU, Rider Utilization & CSV/PDF Tax Exports',
    controls: ['GMV & Take Rate Telemetry', 'Zone Demand Forecast Heatmap', 'Rider Hourly Earnings Report', 'Tax & Commission CSV Export']
  }
];
