import { describe, expect, it } from 'vitest';
import {
  buildPdf,
  INVOICE_PDF_MAX_BYTES,
  PAGE_HEIGHT,
  PAGE_MARGIN,
  PAGE_WIDTH,
  pdfText,
  textWidth,
  wrapText,
} from '../src/pdf.js';
import {
  buildInvoiceDocument,
  invoiceRows,
  invoiceTitle,
  money,
  type InvoiceDocumentInput,
} from '../src/invoice-document.js';

/**
 * The PDF writer and the statement it prints.
 *
 * A hand-rolled PDF is only worth having if it is *correct*, so the assertions here are about
 * the file rather than about the numbers in it: the header, the xref offsets (the one part that
 * produces a file every reader opens and no reader exports), the trailer, and the fact that the
 * whole thing stays a rounding error under the brief's 1 MB.
 */

const decoder = new TextDecoder();

function parse(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/** Every object's declared offset must point at that object's own `N 0 obj`. */
function xrefIsExact(raw: string): boolean {
  const startxref = /startxref\n(\d+)\n%%EOF/.exec(raw);
  if (startxref === null) return false;
  const offset = Number(startxref[1]);
  if (raw.slice(offset, offset + 4) !== 'xref') return false;
  const section = raw.slice(offset).split('\n');
  const count = Number(section[1]?.split(' ')[1] ?? '0');
  for (let index = 1; index < count; index += 1) {
    const declaration = section[2 + index];
    if (declaration === undefined) return false;
    const position = Number(declaration.slice(0, 10));
    if (!raw.startsWith(`${index} 0 obj`, position)) return false;
  }
  return true;
}

describe('a PDF this platform writes', () => {
  const page = {
    texts: [{ text: 'Hello', x: 40, y: 700, size: 12 }],
    rects: [{ x: 0, y: 0, width: 100, height: 50, grey: 0.9 }],
    rules: [{ x1: 40, y1: 600, x2: 500, y2: 600 }],
  };

  it('opens with a header, closes with %%EOF, and has an exact xref', () => {
    const raw = parse(buildPdf([page]));
    expect(raw.startsWith('%PDF-1.7\n')).toBe(true);
    expect(raw.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(xrefIsExact(raw)).toBe(true);
  });

  it('counts every page in the tree and gives each one its own object', () => {
    const raw = parse(buildPdf([page, page, page]));
    expect(raw).toContain('/Type /Pages /Count 3');
    expect(raw.match(/\/Type \/Page /g)).toHaveLength(3);
    expect(xrefIsExact(raw)).toBe(true);
  });

  it('escapes the three characters that would break a literal string', () => {
    expect(pdfText('a (b) c\\d')).toBe('a \\(b\\) c\\\\d');
  });

  it('replaces what Helvetica cannot encode instead of writing mojibake', () => {
    // The Taka sign and Bengali are outside WinAnsi. A `?` is honest; UTF-8 bytes in a
    // WinAnsi string render as "à§³" in Acrobat and look like a number, which is worse.
    expect(pdfText('৳1,850')).toBe('?1,850');
    expect(pdfText('মারিয়া')).toBe('???????');
  });

  it('refuses to write a file with no pages', () => {
    expect(() => buildPdf([])).toThrow(/at least one page/);
  });
});

describe('wrapping', () => {
  it('measures Helvetica rather than guessing a character count', () => {
    // "W" is 944/1000 em, "i" is 222 — an average-width guess wraps both at the same place.
    expect(textWidth('WWWW', 10)).toBeCloseTo(37.76, 2);
    expect(textWidth('iiii', 10)).toBeCloseTo(8.88, 2);
    expect(textWidth('MMMM', 10, true)).toBeCloseTo(33.32, 2);
  });

  it('never returns a line wider than the column', () => {
    const lines = wrapText('Kacchi biryani with borhani and firni for four people', 120, 9);
    for (const line of lines) expect(textWidth(line, 9)).toBeLessThanOrEqual(120);
    expect(lines.join(' ')).toBe('Kacchi biryani with borhani and firni for four people');
  });

  it('breaks a single word that cannot fit rather than letting it run into the margin', () => {
    const lines = wrapText('supercalifragilisticexpialidocious', 40, 10);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(textWidth(line, 10)).toBeLessThanOrEqual(40);
  });
});

function vendorInput(overrides: Partial<InvoiceDocumentInput> = {}): InvoiceDocumentInput {
  return {
    kind: 'vendor_saturday',
    invoiceId: 'a1b2c3d4-0000-4000-8000-000000000000',
    ownerName: 'The Burger Junction',
    ownerDetail: 'Zindabazar, Sylhet',
    storeName: 'Burger Junction — Zindabazar',
    periodStart: '2026-11-21',
    periodEnd: '2026-11-27',
    issuedOn: '2026-11-28',
    status: 'pending',
    totals: {
      netPoisha: 1284500,
      grossPoisha: 1500000,
      commissionPoisha: 225000,
      taxPoisha: 75000,
      smallFeeSharePoisha: 5000,
      adjustmentsPoisha: 14500,
      orderCount: 184,
    },
    lines: [],
    ...overrides,
  };
}

describe('the statement', () => {
  it('calls a rider’s sheet a statement, not an invoice', () => {
    expect(invoiceTitle({ ...vendorInput(), kind: 'rider_friday' })).toContain('Rider');
    expect(invoiceTitle(vendorInput())).toContain('Partner');
  });

  it('prints money in ASCII, because the Taka sign is not in the font', () => {
    expect(money(1284500)).toBe('BDT 12,845');
    expect(money(185050)).toBe('BDT 1,850.50');
    expect(money(-2500)).toBe('-BDT 25');
  });

  it('marks each deduction in words and leaves the amount positive', () => {
    const rows = invoiceRows(vendorInput());
    const commission = rows.find((row) => row.label.includes('commission'));
    expect(commission?.deduction).toBe(true);
    expect(commission?.poisha).toBe(225000);
  });

  it('drops a zero row rather than printing a 0.00 line nobody reads', () => {
    const rows = invoiceRows(
      vendorInput({ totals: { ...vendorInput().totals, smallFeeSharePoisha: 0 } }),
    );
    expect(rows.some((row) => row.label.includes('Small-order'))).toBe(false);
  });

  it('renders a one-page statement well under a megabyte', () => {
    const bytes = buildInvoiceDocument(vendorInput());
    expect(bytes.byteLength).toBeLessThan(INVOICE_PDF_MAX_BYTES);
    expect(bytes.byteLength).toBeLessThan(20_000);
    const raw = parse(bytes);
    expect(xrefIsExact(raw)).toBe(true);
    expect(raw.match(/\/Type \/Page /g)).toHaveLength(1);
    expect(raw).toContain('NET PAYABLE');
  });

  it('adds a page when the lines would run off the sheet, and repeats whose it is', () => {
    const lines = Array.from({ length: 90 }, (_, index) => ({
      memo: `Order ${1000 + index} — 3 items`,
      kind: 'sale',
      poisha: 25000,
    }));
    const raw = parse(buildInvoiceDocument(vendorInput({ lines })));
    expect(raw.match(/\/Type \/Page /g)?.length ?? 0).toBeGreaterThan(1);
    expect(raw).toContain('continued');
    expect(xrefIsExact(raw)).toBe(true);
  });

  it('prints the operator’s flag when the lines no longer add up to the net', () => {
    const raw = parse(buildInvoiceDocument(vendorInput({ linesDisagree: true })));
    expect(raw).toContain('do not add up to the net');
  });

  it('is byte-identical for the same input, so a re-render cannot change a paid week', () => {
    expect(parse(buildInvoiceDocument(vendorInput()))).toBe(
      parse(buildInvoiceDocument(vendorInput())),
    );
  });

  it('keeps everything on the page — no coordinate outside the media box', () => {
    const bytes = buildInvoiceDocument({
      ...vendorInput(),
      lines: Array.from({ length: 12 }, () => ({ memo: 'Order 1042', kind: 'sale', poisha: 25000 })),
    });
    const raw = parse(bytes);
    const mediaBox = new RegExp(
      `0 0 ${PAGE_WIDTH.toFixed(2)} ${PAGE_HEIGHT.toFixed(2)}`.replace(/\./g, '\\.'),
    );
    expect(mediaBox.test(raw)).toBe(true);
    for (const match of raw.matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm/g)) {
      expect(Number(match[1])).toBeGreaterThanOrEqual(0);
      expect(Number(match[1])).toBeLessThanOrEqual(PAGE_WIDTH);
      expect(Number(match[2])).toBeGreaterThanOrEqual(0);
      expect(Number(match[2])).toBeLessThanOrEqual(PAGE_HEIGHT);
    }
    expect(PAGE_MARGIN).toBeGreaterThan(0);
  });
});
