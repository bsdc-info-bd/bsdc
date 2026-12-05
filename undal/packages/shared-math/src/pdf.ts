/**
 * A PDF writer — the file an invoice has to be, without a dependency.
 *
 * An invoice document is an operator's evidence and a partner's receipt, and both of them
 * end up in a PDF. Every PDF library for Node is either hundreds of kilobytes of font
 * binaries or a wrapper around a native module; this platform's Worker has a 10 ms CPU
 * budget and a bundle-size ceiling, and neither survives `pdfkit`.
 *
 * So this writes the format directly. A PDF is:
 *
 *   1. a header (`%PDF-1.7`) and a binary comment that tells tools it is not text;
 *   2. a body of numbered objects — a catalog, a page tree, one page per sheet, a font per
 *      style, a content stream per page;
 *   3. an **xref table**: every object's byte offset, which is the one part a hand-rolled
 *      writer gets wrong, and getting it wrong produces a file that every reader *opens*
 *      and then refuses to export;
 *   4. a trailer with the start of the xref and a `startxref` pointing at it.
 *
 * ### What this deliberately does not do
 *
 *   * **No compression.** A `FlateDecode` stream is 400 bytes smaller on a one-page invoice
 *     and costs a `CompressionStream` round trip plus a second way to be wrong. The budget is
 *     **under 1 MB**, and text streams are kilobytes.
 *   * **No embedded fonts.** Base-14 Helvetica and Helvetica-Bold are in every reader, and
 *     their widths are tabulated in [HELVETICA_WIDTHS] so a line can be wrapped *before* it is
 *     written. A wrapped line in a PDF is a newline in the stream, not a reflow.
 *   * **No images.** The logo is set as type; a 40 kB PNG would be 40× the rest of the file and
 *     would need an XObject, a colour space and a decode filter.
 *
 * The output is deterministic: same input, byte-identical file. That matters because an
 * invoice that changes when it is re-rendered is an invoice somebody will dispute.
 */

/** A4 in PostScript points, portrait. */
export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;
/** The margin every sheet keeps. 42 pt ≈ 15 mm. */
export const PAGE_MARGIN = 42;

/**
 * Helvetica's advance widths, in 1/1000 em, for the printable ASCII range.
 *
 * Written out rather than measured: a PDF that says "I cannot measure" has no way to wrap a
 * line except by guessing a character count, and a vendor's name is exactly the string that
 * guess cuts in half. The values are Adobe's, from `Helvetica.afm`.
 */
const HELVETICA_WIDTHS: readonly number[] = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722,
  722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
  556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
  500, 334, 260, 334, 584,
];

/** Helvetica-Bold's, for the headings — the bold face is wider and must wrap on its own. */
const HELVETICA_BOLD_WIDTHS: readonly number[] = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722,
  722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611,
  611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556,
  500, 389, 280, 389, 584,
];

/**
 * How wide a string is at a size, in points.
 *
 * Anything outside ASCII 0x20–0x7E is measured as the average width of a lowercase letter and
 * *replaced* at write time (see [pdfText]), because the base-14 fonts are WinAnsi and Bengali
 * is not in them. Under-measuring would overflow; over-measuring would wrap early. The average
 * is the honest middle.
 */
export function textWidth(text: string, size: number, bold = false): number {
  const table = bold ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;
  let thousandths = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 32;
    const width = code >= 32 && code <= 126 ? (table[code - 32] ?? 556) : 500;
    thousandths += width;
  }
  return (thousandths / 1000) * size;
}

/**
 * Greedy word wrap.
 *
 * `maxWidth` is in points and is a hard limit: a single word longer than the line is broken
 * mid-word rather than allowed to run into the margin, because an overflowing line in a PDF
 * covers the column beside it and is the one defect a reader notices immediately.
 */
export function wrapText(
  text: string,
  maxWidth: number,
  size: number,
  bold = false,
): string[] {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (textWidth(candidate, size, bold) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current.length > 0) lines.push(current);
    if (textWidth(word, size, bold) <= maxWidth) {
      current = word;
      continue;
    }
    // Break the word itself.
    let rest = word;
    while (textWidth(rest, size, bold) > maxWidth && rest.length > 1) {
      let cut = rest.length - 1;
      while (cut > 1 && textWidth(rest.slice(0, cut), size, bold) > maxWidth) cut -= 1;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    current = rest;
  }
  if (current.length > 0) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

export type FontStyle = 'regular' | 'bold';

export interface TextRun {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly bold?: boolean;
  /** 0–1 grey. Nothing else: a two-colour invoice is a design decision, not a feature. */
  readonly grey?: number;
}

export interface FillRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly grey: number;
}

export interface Rule {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly grey?: number;
}

/** One sheet's marks, in the order they are drawn. */
export interface PdfPage {
  readonly texts: readonly TextRun[];
  readonly rects?: readonly FillRect[];
  readonly rules?: readonly Rule[];
}

/**
 * Escape a string for a PDF literal string.
 *
 * The bytes outside ASCII are replaced with `?`, deliberately. Helvetica is WinAnsi-encoded and
 * Taka, Bengali, an em dash and a curly apostrophe are all outside it; writing their UTF-8 bytes
 * into a literal produces mojibake in Acrobat and a *valid* file that says "à§³" instead of
 * money. The invoice's copy is written to avoid them, and this is the safety net that makes a
 * partner's Bengali name degrade to `?` rather than to garbage. A PDF with the right numbers and
 * three question marks in a name is a document an operator can still pay.
 */
export function pdfText(value: string): string {
  let out = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 63;
    if (character === '\\') out += '\\\\';
    else if (character === '(') out += '\\(';
    else if (character === ')') out += '\\)';
    else if (code >= 32 && code <= 126) out += character;
    else if (character === '\n') out += ' ';
    else out += '?';
  }
  return out;
}

/** The page's content stream: fills, rules and text, in that order. */
function contentStream(page: PdfPage): string {
  const parts: string[] = [];
  for (const rect of page.rects ?? []) {
    parts.push(
      `${rect.grey.toFixed(3)} g`,
      `${fmt(rect.x)} ${fmt(rect.y)} ${fmt(rect.width)} ${fmt(rect.height)} re`,
      'f',
    );
  }
  for (const rule of page.rules ?? []) {
    parts.push(
      `${(rule.grey ?? 0.75).toFixed(3)} G`,
      '0.6 w',
      `${fmt(rule.x1)} ${fmt(rule.y1)} m`,
      `${fmt(rule.x2)} ${fmt(rule.y2)} l`,
      'S',
    );
  }
  for (const run of page.texts) {
    parts.push(
      'BT',
      `/${run.bold === true ? 'F2' : 'F1'} ${fmt(run.size)} Tf`,
      `${(run.grey ?? 0).toFixed(3)} g`,
      `1 0 0 1 ${fmt(run.x)} ${fmt(run.y)} Tm`,
      `(${pdfText(run.text)}) Tj`,
      'ET',
    );
  }
  parts.push('0 g', '0 G', '');
  return parts.join('\n');
}

/** Two decimals, no exponent, no minus-zero. */
function fmt(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return (Object.is(rounded, -0) ? 0 : rounded).toFixed(2);
}

/**
 * Assemble the file.
 *
 * The xref loop is the part that must be exact: object *n*'s offset is the byte length of
 * everything written before it, which is why the body is concatenated (not streamed) and why
 * every string in it is ASCII — a UTF-8 byte count and a character count are not the same
 * number, and that difference is a corrupt xref table.
 */
export function buildPdf(pages: readonly PdfPage[]): Uint8Array {
  if (pages.length === 0) throw new Error('a PDF needs at least one page');

  const objects: string[] = [];
  const pageCount = pages.length;
  // 1 catalog, 2 page tree, 3 font regular, 4 font bold, then (page, contents) pairs.
  const firstPageObject = 5;

  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] =
    `<< /Type /Pages /Count ${pageCount} /Kids [` +
    pages.map((_, index) => `${firstPageObject + index * 2} 0 R`).join(' ') +
    '] >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] =
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  pages.forEach((page, index) => {
    const pageObject = firstPageObject + index * 2;
    const contentObject = pageObject + 1;
    const stream = contentStream(page);
    objects[pageObject] =
      '<< /Type /Page /Parent 2 0 R ' +
      `/MediaBox [0 0 ${fmt(PAGE_WIDTH)} ${fmt(PAGE_HEIGHT)}] ` +
      '/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> ' +
      `/Contents ${contentObject} 0 R >>`;
    objects[contentObject] =
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  /*
   * Bytes, not characters, and the difference matters more here than anywhere else in this
   * file. An xref entry is a *byte* offset, so every chunk is encoded as it is appended and the
   * running length is the byte length. The header's binary marker is four bytes above 127 —
   * written through `latin1` so that each of them is one byte rather than a two-byte UTF-8
   * sequence, which is what a reader uses to decide the file is not text.
   */
  const chunks: Uint8Array[] = [latin1('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')];
  let length = chunks[0]!.length;
  const append = (text: string): void => {
    const bytes = asciiBytes(text);
    chunks.push(bytes);
    length += bytes.length;
  };

  const offsets: number[] = [];
  for (let index = 1; index < objects.length; index += 1) {
    const body = objects[index];
    if (body === undefined) continue;
    offsets[index] = length;
    append(`${index} 0 obj\n${body}\nendobj\n`);
  }

  const xrefStart = length;
  const total = objects.length; // one past the last index
  append(`xref\n0 ${total}\n`);
  append('0000000000 65535 f \n');
  for (let index = 1; index < total; index += 1) {
    append(`${String(offsets[index] ?? 0).padStart(10, '0')} 00000 n \n`);
  }
  append(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

/**
 * A string as one byte per UTF-16 code unit.
 *
 * Every string this writer emits is ASCII by construction — `pdfText` has already replaced the
 * rest — so "one byte per character" is both true and the only way an offset computed in
 * characters can equal one a reader computes in bytes.
 */
function asciiBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    bytes[index] = text.charCodeAt(index) & 0x7f;
  }
  return bytes;
}

/** The same, but bytes above 127 are kept — used only for the binary marker. */
function latin1(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    bytes[index] = text.charCodeAt(index) & 0xff;
  }
  return bytes;
}

/**
 * The one thing a caller wants to know before uploading: is this under a megabyte?
 *
 * The brief's ceiling is **1 MB**, and it is a *ceiling for the document the partner
 * downloads*, not a target. A one-page invoice is 3–8 kB; a forty-page one is under 200. This
 * exists so the assertion is a number rather than a hope, and the test pins both ends.
 */
export const INVOICE_PDF_MAX_BYTES = 1024 * 1024;
