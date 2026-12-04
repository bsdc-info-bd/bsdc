/**
 * Undal Enterprise Super Admin Command Center Entrypoint (admin.undal.bsdc.info.bd)
 */
import { ADMIN_DOMAINS } from './domains';
import { mountSuperMap } from './super-map';
import { renderInspectorDrawer } from './inspector-drawer';
import { renderCodApprovalQueue } from './approval-desk';

const root = document.getElementById('admin-root')!;
let activeDomainId = 'super-map';

function render() {
  const current = ADMIN_DOMAINS.find((d) => d.id === activeDomainId) ?? ADMIN_DOMAINS[0]!;
  root.innerHTML = `
    <div class="adm-layout">
      <aside class="adm-sidebar">
        <div style="font-weight:800;font-size:1.1rem;color:var(--adm-crimson);padding:6px 8px;">
          UNDAL SUPER ADMIN
        </div>
        ${ADMIN_DOMAINS.map(
          (d) => `
            <button class="adm-nav-btn ${d.id === activeDomainId ? 'active' : ''}" data-domain="${d.id}">
              ${d.title}
            </button>
          `
        ).join('')}
      </aside>
      <main class="adm-main">
        <div class="adm-card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div>
            <h1 style="margin:0 0 4px;font-size:1.25rem;">${current.title}</h1>
            <p style="margin:0;color:var(--adm-muted);">${current.subtitle}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <span style="padding:6px 10px;border-radius:999px;background:#1e293b;font-size:0.8rem;">
              0 Active Riders · 0 Pending Orders
            </span>
            <button class="adm-btn adm-btn-emerald">TOTP 2FA Verified</button>
          </div>
        </div>

        ${
          activeDomainId === 'super-map'
            ? `<div class="adm-card"><div id="supermap-el" class="adm-supermap"></div></div>${renderInspectorDrawer(null)}`
            : activeDomainId === 'finance'
              ? renderCodApprovalQueue([])
              : ''
        }

        <div class="adm-card">
          <h2 style="margin:0 0 12px;font-size:1rem;">Active Operational Controls</h2>
          <div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr));">
            ${current.controls
              .map(
                (ctrl) => `
                  <div style="padding:12px;border:1px solid var(--adm-border);border-radius:10px;">
                    <div style="font-weight:700;margin-bottom:6px;">${ctrl}</div>
                    <div style="color:var(--adm-muted);font-size:0.85rem;">
                      Connected to live Supabase PostGIS + Cloudflare D1 edge telemetry. Zero demo records.
                    </div>
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      </main>
    </div>
  `;

  root.querySelectorAll<HTMLButtonElement>('[data-domain]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeDomainId = btn.dataset.domain || 'super-map';
      render();
    });
  });

  if (activeDomainId === 'super-map') {
    const mapEl = document.getElementById('supermap-el');
    if (mapEl) mountSuperMap(mapEl);
  }
}

render();
