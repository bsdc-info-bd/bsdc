/**
 * Undal Public Customer Web & iOS PWA Entrypoint (undal.bsdc.info.bd)
 * Zero demo data — displays polished empty states until real verified vendors go live.
 */
import { fetchRankedFeed, searchAddressNominatim, type RankedVendor } from './api';
import { mountLocationPicker } from './map-picker';

const app = document.getElementById('app')!;
let currentPos = { lat: 24.8949, lng: 91.8687 }; // Default Sylhet center; user updates via GPS/search/pin

function renderVendorCard(v: RankedVendor): string {
  const km = (v.distance_meters / 1000).toFixed(1);
  const trackLabel = v.track === 'HOME_KITCHEN' ? 'Home Kitchen' : 'Restaurant';
  return `
    <article class="undal-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
        <span class="undal-badge">${trackLabel}</span>
        <span class="undal-badge ${v.is_open && v.is_device_online ? 'undal-badge-online' : ''}">
          ${v.is_open && v.is_device_online ? 'Open Now' : 'Offline'}
        </span>
      </div>
      <h3 style="margin:6px 0;">${v.business_name}</h3>
      <p style="margin:4px 0;color:var(--undal-muted);">
        ★ ${Number(v.rating_avg).toFixed(1)} (${v.rating_count}) · ${v.avg_prep_minutes} min · ${km} km
      </p>
      <button class="undal-btn" style="width:100%;margin-top:10px;" data-slug="${v.slug}">
        View Menu &amp; Order COD
      </button>
    </article>
  `;
}

function renderShell() {
  app.innerHTML = `
    <header class="undal-topbar">
      <a class="undal-brand" href="/">
        <span>UNDAL</span>
        <span class="undal-badge">BSDC COD</span>
      </a>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button id="btn-gps" class="undal-btn undal-btn-outline">Use GPS</button>
        <button id="btn-partner" class="undal-btn undal-btn-emerald">Partner With Us</button>
        <button id="btn-auth" class="undal-btn">Sign In</button>
      </div>
    </header>

    <main class="undal-shell">
      <section class="undal-card" style="margin-bottom:18px;">
        <h1 style="margin:0 0 8px;">Fresh Food &amp; Groceries, Delivered Live</h1>
        <p style="margin:0 0 12px;color:var(--undal-muted);">
          Drop your delivery pin on OpenStreetMap or search your area. 100% Cash on Delivery.
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          <input id="addr-search" type="search" placeholder="Search area, road, or landmark..."
            style="flex:1;min-width:140px;padding:10px 12px;border:1px solid var(--undal-border);border-radius:10px;" />
          <button id="btn-search" class="undal-btn">Search</button>
        </div>
        <div id="map-box" class="undal-map-box"></div>
      </section>

      <section id="vendors-section">
        <div class="undal-empty-state">
          <h2>Checking your delivery zone...</h2>
        </div>
      </section>
    </main>
  `;

  const mapEl = document.getElementById('map-box')!;
  const picker = mountLocationPicker(mapEl, currentPos, (pos) => {
    currentPos = pos;
    void loadFeed();
  });

  document.getElementById('btn-gps')?.addEventListener('click', () => {
    navigator.geolocation?.getCurrentPosition((g) => {
      currentPos = { lat: g.coords.latitude, lng: g.coords.longitude };
      picker.setPin(currentPos);
      void loadFeed();
    });
  });

  document.getElementById('btn-search')?.addEventListener('click', async () => {
    const q = (document.getElementById('addr-search') as HTMLInputElement).value.trim();
    if (!q) return;
    const hits = await searchAddressNominatim(q);
    if (hits[0]) {
      currentPos = { lat: Number(hits[0].lat), lng: Number(hits[0].lon) };
      picker.setPin(currentPos);
      void loadFeed();
    }
  });

  void loadFeed();
}

async function loadFeed() {
  const section = document.getElementById('vendors-section')!;
  const feed = await fetchRankedFeed(currentPos.lat, currentPos.lng);
  if (feed.ranked_open_vendors.length === 0 && feed.currently_closed.length === 0) {
    section.innerHTML = `
      <div class="undal-empty-state">
        <span class="undal-badge">Live PostGIS Zone Check</span>
        <h2 style="margin:12px 0 6px;">No vendors active in your delivery zone yet</h2>
        <p style="color:var(--undal-muted);max-width:520px;margin:0 auto 16px;">
          Undal operates with 100% real verified restaurants and home kitchens. As soon as a partner
          passes Admin KYC verification in your zone, their live menu will appear here automatically.
        </p>
      </div>
    `;
    return;
  }

  section.innerHTML = `
    <h2 style="margin:0 0 12px;">Open Now Near You (${feed.ranked_open_vendors.length})</h2>
    <div class="undal-grid">
      ${feed.ranked_open_vendors.map(renderVendorCard).join('')}
    </div>
  `;
}

renderShell();
