/**
 * Lightweight Vector PDF 1.4 Synthesizer (< 1 MB, zero native deps)
 * Generates branded Undal weekly Rider (Friday) & Vendor (Saturday) invoices.
 */
import { formatBdt } from '@undal/shared-math';

export interface InvoicePdfInput {
  settlementPeriodKey: string;
  recipientType: 'RIDER' | 'VENDOR';
  recipientName: string;
  recipientId: string;
  grossPaisa: number;
  commissionPaisa: number;
  taxPaisa: number;
  bonusPaisa: number;
  promoDeductionPaisa: number;
  penaltyPaisa: number;
  netPayoutPaisa: number;
  generatedIso: string;
}

function escapePdfText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function buildUndalInvoicePdfBytes(inv: InvoicePdfInput): Uint8Array {
  const lines = [
    'UNDAL BY BSDC — WEEKLY SETTLEMENT INVOICE',
    `Period Key: ${inv.settlementPeriodKey}   |   Type: ${inv.recipientType}`,
    `Recipient: ${inv.recipientName} (${inv.recipientId})`,
    `Generated UTC: ${inv.generatedIso}`,
    '----------------------------------------------------------------------',
    `Gross Earnings / Sales:        ${formatBdt(inv.grossPaisa)}`,
    `Platform Commission (15%):    -${formatBdt(inv.commissionPaisa)}`,
    `Tax Pool (5%):                -${formatBdt(inv.taxPaisa)}`,
    `3% Order / Bundle Bonus:      +${formatBdt(inv.bonusPaisa)}`,
    `Promo / 25% Flash Box:        -${formatBdt(inv.promoDeductionPaisa)}`,
    `SLA Penalties:                -${formatBdt(inv.penaltyPaisa)}`,
    '----------------------------------------------------------------------',
    `NET PAYOUT DUE:                ${formatBdt(inv.netPayoutPaisa)}`,
    'Licensed under PASVL_LOSDA — undal.bsdc.info.bd'
  ];

  let stream = 'BT\n/F1 11 Tf\n50 760 Td\n16 TL\n';
  lines.forEach((line, idx) => {
    stream += idx === 0 ? `(${escapePdfText(line)}) Tj\n` : `T* (${escapePdfText(line)}) Tj\n`;
  });
  stream += 'ET\n';

  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
    `5 0 obj << /Length ${stream.length} >> stream\n${stream}endstream endobj\n`
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
