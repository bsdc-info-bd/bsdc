/**
 * Interactive Admin Approval Desk:
 * - Vendor & Rider KYC Verification Queue (Cloudinary Docs)
 * - Rider COD Shift-End Settlement Queue (ImgBB Selfie + bKash TrxID + Screenshot)
 * - Weekly Friday/Saturday Invoice Payout Queue (< 1 MB Cloudinary PDF)
 */

export interface PendingCodSettlement {
  id: string;
  rider_id: string;
  amount_paisa: number;
  bkash_trx_id: string;
  sender_bkash_number: string;
  sender_account_name: string;
  selfie_imgbb_url: string;
  bkash_screenshot_imgbb_url: string;
}

export function renderCodApprovalQueue(items: PendingCodSettlement[]): string {
  if (items.length === 0) {
    return `
      <div class="adm-card">
        <h3 style="margin:0 0 6px;">COD Shift-End Settlement Queue</h3>
        <p style="margin:0;color:var(--adm-muted);font-size:0.85rem;">
          0 pending COD settlements. When riders submit bKash Send Money proofs from their shift-end lock screen,
          they appear here for one-click verification and automatic unlock.
        </p>
      </div>
    `;
  }

  return `
    <div class="adm-card">
      <h3 style="margin:0 0 12px;">COD Shift-End Settlement Queue (${items.length})</h3>
      <div style="display:grid;gap:10px;">
        ${items
          .map(
            (c) => `
              <div style="padding:12px;border:1px solid var(--adm-border);border-radius:10px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;align-items:center;">
                <div>
                  <strong>Rider ${c.rider_id}</strong> · ৳${(c.amount_paisa / 100).toFixed(2)}<br/>
                  <span style="color:var(--adm-muted);font-size:0.82rem;">
                    TrxID: ${c.bkash_trx_id} · Sender: ${c.sender_account_name} (${c.sender_bkash_number})
                  </span>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <a class="adm-btn" style="background:#334155;text-decoration:none;" href="${c.selfie_imgbb_url}" target="_blank" rel="noopener">Selfie</a>
                  <a class="adm-btn" style="background:#334155;text-decoration:none;" href="${c.bkash_screenshot_imgbb_url}" target="_blank" rel="noopener">bKash Proof</a>
                  <button class="adm-btn adm-btn-emerald" data-approve-cod="${c.id}" data-rider-id="${c.rider_id}">Approve &amp; Unlock</button>
                </div>
              </div>
            `
          )
          .join('')}
      </div>
    </div>
  `;
}
