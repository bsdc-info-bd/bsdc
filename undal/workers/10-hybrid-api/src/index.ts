/**
 * Undal Worker #10: hybrid.api.undal.bsdc.info.bd
 * Idempotent Weekly Invoice Generator (Friday Riders / Saturday Vendors)
 * with < 1 MB Vector PDF upload to Cloudinary + COD Shift-End Settlement Intake.
 */
import { UndalSupabaseClient } from '@undal/shared-auth';
import { buildUndalInvoicePdfBytes } from './pdf-builder.js';

export interface HybridEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  CLOUDINARY_CLOUD_NAME: string;
  CLOUDINARY_UPLOAD_PRESET: string;
  UNDAL_OFFICIAL_BKASH_NUMBER: string;
}

async function uploadPdfToCloudinary(
  pdfBytes: Uint8Array,
  fileName: string,
  env: HybridEnv
): Promise<string> {
  const form = new FormData();
  form.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), `${fileName}.pdf`);
  form.append('upload_preset', env.CLOUDINARY_UPLOAD_PRESET);
  form.append('folder', 'undal/invoices');

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/raw/upload`,
    { method: 'POST', body: form }
  );
  if (!res.ok) throw new Error(`Cloudinary PDF upload failed: ${res.status}`);
  const data = (await res.json()) as { secure_url: string };
  return data.secure_url;
}

export default {
  async fetch(request: Request, env: HybridEnv): Promise<Response> {
    const url = new URL(request.url);
    const db = new UndalSupabaseClient({ url: env.SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });

    if (url.pathname === '/health') {
      return Response.json({
        service: 'undal-hybrid-api',
        gateway: 'hybrid.api.undal.badc.info.bd',
        status: 'ok'
      });
    }

    if (url.pathname === '/v1/gateway/resolve' && request.method === 'GET') {
      const target = url.searchParams.get('service') ?? 'core';
      return Response.json({
        canonical_domain: `${target}.api.undal.bsdc.info.bd`,
        compatibility_gateway: 'hybrid.api.undal.badc.info.bd',
        failover_ready: true
      });
    }

    if (url.pathname === '/v1/invoices/generate' && request.method === 'POST') {
      const b = (await request.json()) as {
        settlement_period_key: string;
        recipient_type: 'RIDER' | 'VENDOR';
        recipient_id: string;
        recipient_name: string;
        gross_amount_paisa: number;
        commission_paisa?: number;
        tax_paisa?: number;
        bonus_paisa?: number;
        promo_deduction_paisa?: number;
        penalty_paisa?: number;
        net_payout_paisa: number;
      };

      const existing = await db.select(
        'weekly_invoices',
        `settlement_period_key=eq.${b.settlement_period_key}&recipient_type=eq.${b.recipient_type}&recipient_id=eq.${b.recipient_id}&select=id,pdf_cloudinary_url,status`
      );
      if (existing.length > 0) {
        return Response.json({ idempotent_hit: true, invoice: existing[0] });
      }

      const pdfBytes = buildUndalInvoicePdfBytes({
        settlementPeriodKey: b.settlement_period_key,
        recipientType: b.recipient_type,
        recipientName: b.recipient_name,
        recipientId: b.recipient_id,
        grossPaisa: b.gross_amount_paisa,
        commissionPaisa: b.commission_paisa ?? 0,
        taxPaisa: b.tax_paisa ?? 0,
        bonusPaisa: b.bonus_paisa ?? 0,
        promoDeductionPaisa: b.promo_deduction_paisa ?? 0,
        penaltyPaisa: b.penalty_paisa ?? 0,
        netPayoutPaisa: b.net_payout_paisa,
        generatedIso: new Date().toISOString()
      });

      const pdfUrl = await uploadPdfToCloudinary(
        pdfBytes,
        `${b.settlement_period_key}-${b.recipient_id}`,
        env
      );

      const created = await db.insert('weekly_invoices', {
        settlement_period_key: b.settlement_period_key,
        recipient_type: b.recipient_type,
        recipient_id: b.recipient_id,
        gross_amount_paisa: b.gross_amount_paisa,
        commission_paisa: b.commission_paisa ?? 0,
        tax_paisa: b.tax_paisa ?? 0,
        bonus_paisa: b.bonus_paisa ?? 0,
        promo_deduction_paisa: b.promo_deduction_paisa ?? 0,
        penalty_paisa: b.penalty_paisa ?? 0,
        net_payout_paisa: b.net_payout_paisa,
        status: 'GENERATED',
        pdf_cloudinary_url: pdfUrl
      });

      return Response.json({ idempotent_hit: false, invoice: created[0] }, { status: 201 });
    }

    if (url.pathname === '/v1/cod/config' && request.method === 'GET') {
      return Response.json({ official_bkash_number: env.UNDAL_OFFICIAL_BKASH_NUMBER });
    }

    if (url.pathname === '/v1/cod/submit' && request.method === 'POST') {
      const b = (await request.json()) as {
        rider_id: string;
        amount_paisa: number;
        selfie_imgbb_url: string;
        bkash_trx_id: string;
        bkash_screenshot_imgbb_url: string;
        sender_bkash_number: string;
        sender_account_name: string;
      };
      if (!b.selfie_imgbb_url || !b.bkash_trx_id || !b.bkash_screenshot_imgbb_url) {
        return Response.json({ error: 'All 4 COD settlement proofs are mandatory' }, 400);
      }
      const created = await db.insert('cod_settlements', {
        ...b,
        status: 'PENDING_REVIEW'
      });
      return Response.json({ settlement: created[0] }, { status: 201 });
    }

    return Response.json({ error: 'Not Found' }, 404);
  }
};
