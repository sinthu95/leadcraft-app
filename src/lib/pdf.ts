/** Schlichte, gut lesbare PDF-Dokumente (Angebot, Auftragsbestätigung, Rechnungsentwurf, Bericht). */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface PdfBlock {
  type: 'h1' | 'h2' | 'p' | 'small' | 'table' | 'space';
  text?: string;
  rows?: string[][];
  widths?: number[];
}

const GOLD = rgb(0.69, 0.58, 0.36);
const INK = rgb(0.13, 0.13, 0.15);
const MUTED = rgb(0.42, 0.42, 0.45);

/** WinAnsi kann keine Sonderzeichen außerhalb Latin-1; ersetzen statt abbrechen. */
function safe(s: string) {
  return s.replace(/[–—]/g, '-').replace(/[„“”]/g, '"').replace(/[‘’‚]/g, "'").replace(/…/g, '...').replace(/[•·]/g, '-').replace(/[^\x00-\xFF€]/g, '');
}

export async function renderPdf(title: string, header: { brand: string; sub?: string }, blocks: PdfBlock[], footer: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const M = 56;
  let page = doc.addPage([W, H]);
  let y = H - M;

  const drawHeader = () => {
    page.drawText(safe(header.brand), { x: M, y: H - 40, size: 10, font: bold, color: GOLD });
    if (header.sub) page.drawText(safe(header.sub), { x: M, y: H - 53, size: 8, font, color: MUTED });
    page.drawLine({ start: { x: M, y: H - 62 }, end: { x: W - M, y: H - 62 }, thickness: 0.5, color: GOLD });
    page.drawText(safe(footer), { x: M, y: 30, size: 7, font, color: MUTED, maxWidth: W - 2 * M });
    y = H - 90;
  };
  drawHeader();
  const ensure = (h: number) => {
    if (y - h < 60) {
      page = doc.addPage([W, H]);
      drawHeader();
    }
  };
  const wrap = (text: string, f: typeof font, size: number, maxW: number) => {
    const out: string[] = [];
    for (const para of safe(text).split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const t = line ? line + ' ' + word : word;
        if (f.widthOfTextAtSize(t, size) > maxW && line) {
          out.push(line);
          line = word;
        } else line = t;
      }
      out.push(line);
    }
    return out;
  };

  for (const b of blocks) {
    if (b.type === 'space') {
      y -= 10;
      continue;
    }
    if (b.type === 'table' && b.rows) {
      const widths = b.widths ?? b.rows[0].map(() => (W - 2 * M) / b.rows![0].length);
      for (let r = 0; r < b.rows.length; r++) {
        const isHead = r === 0;
        const cells = b.rows[r].map((c, i) => wrap(c, isHead ? bold : font, 9, widths[i] - 6));
        const h = Math.max(...cells.map((c) => c.length)) * 12 + 6;
        ensure(h);
        let x = M;
        cells.forEach((lines, i) => {
          const right = i > 0 && /€|^\d/.test(b.rows![r][i]);
          lines.forEach((ln, k) => {
            const tw = (isHead ? bold : font).widthOfTextAtSize(ln, 9);
            page.drawText(ln, { x: right ? x + widths[i] - 6 - tw : x, y: y - 10 - k * 12, size: 9, font: isHead ? bold : font, color: INK });
          });
          x += widths[i];
        });
        y -= h;
        page.drawLine({ start: { x: M, y: y + 2 }, end: { x: W - M, y: y + 2 }, thickness: isHead ? 0.6 : 0.2, color: isHead ? GOLD : MUTED });
      }
      y -= 6;
      continue;
    }
    const size = b.type === 'h1' ? 18 : b.type === 'h2' ? 12 : b.type === 'small' ? 8 : 10;
    const f = b.type === 'h1' || b.type === 'h2' ? bold : font;
    const lines = wrap(b.text ?? '', f, size, W - 2 * M);
    ensure(lines.length * (size + 4) + 6);
    for (const ln of lines) {
      page.drawText(ln, { x: M, y: y - size, size, font: f, color: b.type === 'small' ? MUTED : INK });
      y -= size + 4;
    }
    y -= b.type === 'h1' ? 10 : 6;
  }
  return doc.save();
}
